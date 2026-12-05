# Owner: Vaidik (P3 / read-only catalog adapter and scoped writes)
import json
from datetime import datetime, timezone
from uuid import UUID

import psycopg
from fastapi import HTTPException
from psycopg.rows import dict_row
from .config import settings


def query(sql, args=(), *, write=False):
    cfg = settings()
    url = cfg.database_service_url if write else cfg.database_readonly_url
    if not url:
        raise HTTPException(503, "Database is not configured")
    try:
        with psycopg.connect(url, row_factory=dict_row, connect_timeout=5) as db:
            db.execute("set statement_timeout = '5s'")
            return db.execute(sql, args).fetchall()
    except psycopg.Error as exc:
        # Never return SQL, connection strings, or patient data to the caller.
        raise HTTPException(409 if exc.sqlstate == "P0001" else 503,
                            "Database request rejected or temporarily unavailable") from None


def catalog():
    return query("select id as medicine_id,brand,generic_name,composition,salt_key,strength,"
                 "form,pack_size,manufacturer,category,mrp,rx_required,is_jan_aushadhi from public.medicines")


def medicine(medicine_id):
    found = next((m for m in catalog() if str(m["medicine_id"]) == str(medicine_id)), None)
    if not found:
        raise HTTPException(404, "Unknown medicine")
    return found


def candidates(ids, lat, lng, radius):
    return query("select * from public.basket_candidates(%s::uuid[],%s,%s,%s)", (ids, lat, lng, radius))


def cached_info(medicine_id):
    rows = query("select * from public.medicine_info where medicine_id=%s "
                 "and generated_at > now()-interval '30 days'", (medicine_id,))
    return rows[0] if rows else None


def save_info(medicine_id, info, model):
    if settings().database_service_url:
        query("insert into public.medicine_info(medicine_id,uses,side_effects,precautions,source,model) "
              "values(%s,%s::jsonb,%s::jsonb,%s::jsonb,%s,%s) on conflict(medicine_id) do update set "
              "uses=excluded.uses,side_effects=excluded.side_effects,precautions=excluded.precautions,"
              "source=excluded.source,model=excluded.model,generated_at=now(),reviewed=false returning medicine_id",
              (medicine_id, json.dumps(info["uses"]), json.dumps(info["side_effects"]),
               json.dumps(info["precautions"]), info["source"], model), write=True)


def reserve(payload):
    rows = query("select * from public.reserve_item(%s,%s,%s,%s)",
                 (payload.store_id, payload.medicine_id, payload.qty, payload.contact), write=True)
    return json.loads(json.dumps(rows[0], default=str))


def now():
    return datetime.now(timezone.utc).isoformat()


def stringify(value):
    return str(value) if isinstance(value, UUID) else value
