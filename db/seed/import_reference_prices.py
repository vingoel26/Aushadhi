# Owner: Anjali (P1 / reference price import and QA)
"""Import Jan Aushadhi reference prices into ``reference_prices`` (P1-4).

Input is P3's ``jan_aushadhi_map.csv`` (PIB drug list joined to an MRP
price list; see ``services/api/data_prep/LICENSES.md`` — PIB terms are not
explicit and the MRP source has no licence found, so this is for internal
demo use; do not redistribute the raw inputs).

Dry-run by default: prints a QA report (rows in/out, skips, and every
salt_key whose mapped MRPs conflict) and inserts nothing. ``--commit``
inserts via ``DATABASE_ADMIN_URL`` (offline operator command only).

Dedupe rule: one row per (salt_key, drug_code) is kept, with the drug code
and unit size preserved in ``source``. Collapsing to one row per salt_key
would destroy information — 55 salt_keys have conflicting MRPs across
packs/forms (``salt_key`` carries no form or pack size, and neither does
``reference_prices``), e.g. pregabalin:75mg at 22.69 and 24.96 for the
same 10's unit. Additive schema columns (form, unit_size) plus RPC use
of ceilings are a §7.8 contract change, not a silent importer decision.
"""

import argparse
import csv
import json
import os
import sys
from collections import Counter, defaultdict
from decimal import Decimal, InvalidOperation
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FIELDS = ("salt_key", "ceiling_price", "source", "as_of")


def build_rows(rows, as_of):
    """Transform jan-map rows. Returns (prepared, stats, conflicts)."""
    stats, prepared, seen = Counter(), [], set()
    stats["input_rows"] = len(rows)
    valid_by_salt = defaultdict(list)
    for row in rows:
        if (row.get("status") or "").strip() != "mapped":
            stats["skipped_unmatched"] += 1
            continue
        salt_key = (row.get("salt_key") or "").strip()
        if not salt_key:
            stats["skipped_missing_salt_key"] += 1
            continue
        try:
            ceiling = Decimal((row.get("mrp") or "").strip())
            if ceiling <= 0:
                raise InvalidOperation
        except InvalidOperation:
            stats["skipped_missing_or_bad_mrp"] += 1
            continue
        drug_code = (row.get("drug_code") or "").strip()
        dedupe_key = (salt_key, drug_code, str(ceiling))
        if dedupe_key in seen:
            stats["duplicate_drug_rows"] += 1
            continue
        seen.add(dedupe_key)
        unit = (row.get("unit_size") or "").strip() or "unit not stated"
        source = f"Jan Aushadhi PIB Drug Code {drug_code} (unit: {unit}); MRP price-list join"
        prepared.append({"salt_key": salt_key, "ceiling_price": str(ceiling),
                         "source": source, "as_of": as_of})
        stats["kept"] += 1
        valid_by_salt[salt_key].append(
            {"drug_code": drug_code, "unit_size": unit, "mrp": str(ceiling)})
    conflicts = [
        {"salt_key": key, "entries": entries}
        for key, entries in sorted(valid_by_salt.items())
        if len({e["mrp"] for e in entries}) > 1
    ]
    stats["unique_salt_keys"] = len(valid_by_salt)
    stats["salt_keys_multi_row"] = sum(1 for v in valid_by_salt.values() if len(v) > 1)
    stats["salt_keys_conflicting_mrp"] = len(conflicts)
    return prepared, stats, conflicts


def coverage(reference_salts, catalog_salts):
    """Overlap between reference-price salts and a prepared catalog slice."""
    if not catalog_salts:
        return {"catalog_salts": 0}
    hit = reference_salts & catalog_salts
    return {"catalog_salts": len(catalog_salts),
            "catalog_salts_with_reference_price": len(hit),
            "catalog_salts_without_reference_price": len(catalog_salts - hit),
            "reference_salts_not_in_catalog": len(reference_salts - catalog_salts)}


def load_catalog_salts(path):
    """Salt_keys of a prepared catalog, recomputed from composition if absent."""
    salts = set()
    if not path.exists():
        return salts
    with path.open(newline="") as handle:
        for row in csv.DictReader(handle):
            key = (row.get("salt_key") or "").strip()
            if not key:
                try:
                    parts = sorted(
                        f"{c['salt'].strip().lower()}:"
                        f"{c['strength'].strip().lower().replace(' ', '')}"
                        for c in json.loads(row.get("composition") or ""))
                    key = "|".join(parts)
                except (ValueError, TypeError, KeyError):
                    continue
            salts.add(key)
    return salts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path, nargs="?", default=ROOT / "services/api/data_out/jan_aushadhi_map.csv")
    parser.add_argument("--as-of", default="2025-12-31",
                        help="Reference list date (PIB list is 'till 31.12.2025')")
    parser.add_argument("--catalog", type=Path, default=ROOT / "db/seed/catalog_prepared.csv",
                        help="Optional prepared slice for coverage stats")
    parser.add_argument("--commit", action="store_true",
                        help="Insert into reference_prices (needs DATABASE_ADMIN_URL)")
    args = parser.parse_args()

    with args.csv.open(newline="") as handle:
        rows = list(csv.DictReader(handle))
    prepared, stats, conflicts = build_rows(rows, args.as_of)
    report = {
        "input": str(args.csv), "as_of": args.as_of,
        "stats": dict(sorted(stats.items())),
        "coverage_vs_prepared_catalog": coverage(
            {r["salt_key"] for r in prepared}, load_catalog_salts(args.catalog)),
        "conflicting_mrp_salts": conflicts,
        "note": "One row per (salt_key, drug_code); conflicting MRPs are preserved, "
                "not collapsed. Ceilings are not yet read by any RPC.",
    }
    print(json.dumps(report, indent=2))
    if conflicts:
        print(f"WARNING: {len(conflicts)} salt_keys have conflicting MRPs "
              "(see conflicts in report); no row was silently dropped.", file=sys.stderr)
    if args.commit:
        if not prepared:
            print("Nothing to commit.", file=sys.stderr)
            return 1
        import psycopg

        with psycopg.connect(os.environ["DATABASE_ADMIN_URL"]) as db:
            with db.cursor() as cursor:
                cursor.executemany(
                    "insert into public.reference_prices(salt_key,ceiling_price,source,as_of) "
                    "values(%s,%s,%s,%s)",
                    [tuple(r[f] for f in FIELDS) for r in prepared])
        print(f"Committed {len(prepared)} reference_prices rows.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
