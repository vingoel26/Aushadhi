# Owner: Anjali (P1 / licensed catalog import and QA)
"""Import a licensed CSV. DATABASE_ADMIN_URL is used only by this offline operator command."""
import argparse
import csv
import json
import os
import re
import uuid
from decimal import Decimal
from pathlib import Path

import psycopg


def normalize(value):
    return re.sub(r"\s+", " ", value.strip().lower())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("csv", type=Path)
    parser.add_argument("--source", required=True)
    parser.add_argument("--licence", required=True, help="Reuse licence verified by the importer")
    parser.add_argument("--commit", action="store_true")
    args = parser.parse_args()
    clean, errors, seen, ids, seen_ids = [], [], set(), [], set()
    with args.csv.open(newline="") as handle:
        for line, row in enumerate(csv.DictReader(handle), 2):
            try:
                composition = json.loads(row["composition"])
                salts = sorted(f"{normalize(c['salt'])}:{normalize(c['strength']).replace(' ', '')}"
                               for c in composition)
                required = ("brand", "generic_name", "strength", "form", "pack_size", "manufacturer", "category")
                if not salts or any(not row[k].strip() for k in required):
                    raise ValueError("Missing required metadata")
                key = (normalize(row["brand"]), normalize(row["strength"]), normalize(row["form"]), row["pack_size"])
                if key in seen:
                    raise ValueError("Duplicate catalog key")
                seen.add(key)
                if row["rx_required"] not in ("true", "false"):
                    raise ValueError("rx_required must explicitly be true or false")
                mrp = Decimal(row["mrp"])
                if mrp < 0:
                    raise ValueError("MRP cannot be negative")
                # Optional upstream medicine_id: preserved so demo offers /
                # other deterministic references keep resolving after load.
                medicine_id = (row.get("medicine_id") or "").strip() or None
                if medicine_id:
                    uuid.UUID(medicine_id)  # ValueError -> row error below
                    if medicine_id in seen_ids:
                        raise ValueError("Duplicate medicine_id")
                    seen_ids.add(medicine_id)
                ids.append(medicine_id)
                clean.append(tuple(row[k].strip() for k in required) + (
                    json.dumps(composition), "|".join(salts), row["rx_required"] == "true", mrp,
                    row.get("schedule") or None, row.get("barcode") or None,
                    row.get("is_jan_aushadhi") == "true"))
            except (KeyError, ValueError, TypeError, ArithmeticError) as exc:
                errors.append({"line": line, "error": str(exc)})
    report = {"source": args.source, "licence": args.licence, "valid": len(clean), "errors": errors}
    print(json.dumps(report, indent=2))
    if errors:
        raise SystemExit(1)
    if args.commit:
        if any(ids) and not all(ids):
            raise SystemExit("medicine_id must be present on every row or on none; "
                             "mixed files would silently mint new ids for some rows")
        with psycopg.connect(os.environ["DATABASE_ADMIN_URL"]) as db:
            with db.cursor() as cursor:
                if all(ids):
                    cursor.executemany(
                        "insert into public.medicines(id,brand,generic_name,strength,form,pack_size,manufacturer,category,"
                        "composition,salt_key,rx_required,mrp,schedule,barcode,is_jan_aushadhi) "
                        "values(%s,%s,%s,%s,%s,%s,%s,%s,%s::jsonb,%s,%s,%s,%s,%s,%s)",
                        [(med_id, *values) for med_id, values in zip(ids, clean, strict=True)])
                else:
                    cursor.executemany(
                        "insert into public.medicines(brand,generic_name,strength,form,pack_size,manufacturer,category,"
                        "composition,salt_key,rx_required,mrp,schedule,barcode,is_jan_aushadhi) "
                        "values(%s,%s,%s,%s,%s,%s,%s,%s::jsonb,%s,%s,%s,%s,%s,%s)", clean)


if __name__ == "__main__":
    main()
