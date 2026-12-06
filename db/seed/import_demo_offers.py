# Owner: Anjali (P1 / labelled demo offers loader)
"""Load synthetic demo offers as batches + purchase movements (P1-8).

Input: P3's ``offers_dense.csv`` (source='demo'; deterministic upstream
medicine/store ids). Each offer becomes ONE batch (selling_price=price,
purchase_price=80% of price, mirroring ``db/seed/dev.sql``) plus ONE
purchase stock movement — never direct ``store_stock`` inserts, so the
ledger invariant (stock = signed movements) holds via the existing
trigger. The upstream approximate ``availability`` column is NOT stored;
public buckets are derived from quantity at query time. Mismatches
between the column and qty are counted in QA.

Dry-run by default. ``--commit`` inserts batches then movements in a
single transaction: run it once on a freshly reset database (re-running
without a reset will conflict on batch ids and roll back, loudly).
"""

import argparse
import csv
import json
import os
import sys
import uuid
from collections import Counter
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BATCH_NS = uuid.uuid5(uuid.NAMESPACE_URL, "https://sasta-dawa.invalid/demo-batches")


def build_batches(offers, store_ids=None, medicine_ids=None, expiry=None):
    """Validate offers and build batch dicts, sorted deterministically."""
    stats, batches, seen = Counter(), [], set()
    stats["input_rows"] = len(offers)
    valid = []
    for row in offers:
        if (row.get("source") or "").strip() != "demo":
            stats["skipped_non_demo_source"] += 1
            continue
        store_id = (row.get("store_id") or "").strip()
        medicine_id = (row.get("medicine_id") or "").strip()
        if store_ids is not None and store_id not in store_ids:
            stats["skipped_unknown_store"] += 1
            continue
        if medicine_ids is not None and medicine_id not in medicine_ids:
            stats["skipped_medicine_not_in_catalog"] += 1
            continue
        try:
            qty = int((row.get("qty") or "").strip())
        except ValueError:
            stats["skipped_invalid_qty_or_price"] += 1
            continue
        if qty == 0:  # out-of-stock offer: no batch/movement to load
            stats["skipped_out_of_stock"] += 1
            continue
        try:
            price = Decimal((row.get("price") or "").strip())
            mrp = Decimal((row.get("mrp") or "").strip())
            if qty < 0 or price <= 0 or mrp <= 0 or price > mrp:
                raise InvalidOperation
        except InvalidOperation:
            stats["skipped_invalid_qty_or_price"] += 1
            continue
        pair = (store_id, medicine_id)
        if pair in seen:
            stats["skipped_duplicate_store_medicine"] += 1
            continue
        seen.add(pair)
        if ((qty <= 5) != ((row.get("availability") or "").strip() == "low")):
            stats["availability_column_mismatch"] += 1
        valid.append((store_id, medicine_id, qty, price, mrp))
    for index, (store_id, medicine_id, qty, price, mrp) in enumerate(
            sorted(valid), start=1):
        batches.append({
            "id": str(uuid.uuid5(BATCH_NS, f"{store_id}:{medicine_id}")),
            "store_id": store_id, "medicine_id": medicine_id,
            "batch_no": f"DEMO-{index:04d}", "expiry_date": expiry,
            "mrp": str(mrp),
            "purchase_price": str((price * Decimal("0.8")).quantize(Decimal("0.01"))),
            "selling_price": str(price), "_qty": qty,
        })
    stats["batches"] = len(batches)
    return batches, stats


def load_id_set(path, column, amenity_pharmacy_only=False):
    """IDs from a CSV, optionally restricted to pharmacy rows (stores)."""
    ids = set()
    if not path or not path.exists():
        return ids
    with path.open(newline="") as handle:
        for row in csv.DictReader(handle):
            if amenity_pharmacy_only and (row.get("amenity") or "").strip() != "pharmacy":
                continue
            value = (row.get(column) or "").strip()
            if value:
                ids.add(value)
    return ids


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path, nargs="?",
                        default=ROOT / "services/api/data_out/offers_dense.csv")
    parser.add_argument("--stores", type=Path,
                        default=ROOT / "services/api/data_out/stores_osm.csv",
                        help="Store CSV whose pharmacy ids are accepted")
    parser.add_argument("--catalog", type=Path,
                        default=ROOT / "db/seed/catalog_prepared.csv",
                        help="Prepared catalog whose medicine_ids are accepted")
    parser.add_argument("--expiry-days", type=int, default=365)
    parser.add_argument("--commit", action="store_true")
    args = parser.parse_args()

    if not args.catalog.exists():
        print(json.dumps({"error": f"catalog not found: {args.catalog}",
                          "hint": "run prepare_catalog.py --include-medicines "
                                  "on the offers file first"}), file=sys.stderr)
        return 2
    expiry = (date.today() + timedelta(days=args.expiry_days)).isoformat()
    with args.csv.open(newline="") as handle:
        offers = list(csv.DictReader(handle))
    store_ids = load_id_set(args.stores, "store_id", amenity_pharmacy_only=True)
    medicine_ids = load_id_set(args.catalog, "medicine_id")
    batches, stats = build_batches(offers, store_ids, medicine_ids, expiry=expiry)
    print(json.dumps({
        "input": str(args.csv), "expiry_date": expiry,
        "offer_medicines_not_in_catalog": sorted(
            {(o.get("medicine_id") or "").strip() for o in offers} - medicine_ids - {""}),
        "stats": dict(sorted(stats.items())),
        "note": "Dry-run: batches + one purchase movement each, on commit. "
                "Run once after a database reset.",
    }, indent=2))
    if args.commit:
        if not batches:
            print("Nothing to commit.", file=sys.stderr)
            return 1
        import psycopg

        with psycopg.connect(os.environ["DATABASE_ADMIN_URL"]) as db:
            with db.cursor() as cursor:
                cursor.executemany(
                    "insert into public.batches(id,store_id,medicine_id,batch_no,expiry_date,"
                    "mrp,purchase_price,selling_price) values(%s,%s,%s,%s,%s,%s,%s,%s)",
                    [(b["id"], b["store_id"], b["medicine_id"], b["batch_no"],
                      b["expiry_date"], b["mrp"], b["purchase_price"], b["selling_price"])
                     for b in batches])
                cursor.executemany(
                    "insert into public.stock_movements(store_id,batch_id,type,qty) "
                    "values(%s,%s,'purchase',%s)",
                    [(b["store_id"], b["id"], b["_qty"]) for b in batches])
        print(f"Committed {len(batches)} demo batches+movement pairs (source stores/medicines as-is).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
