# Owner: Anjali (P1 / catalog preparation bridge)
"""Bridge Vaidik's normalized catalog into P1's importer format (P1-3).

Reads ``medicine_normalized.csv`` (dirtier, wider source produced by P3's
data-prep pipeline) and writes an importer-ready CSV with exactly the columns
``db/seed/import_catalog.py`` expects::

    brand,generic_name,composition,strength,form,pack_size,manufacturer,
    category,rx_required,mrp,schedule,barcode,is_jan_aushadhi

This script never writes to the database. Review its QA report, then load
with ``import_catalog.py --commit`` only when a database is available.

Honesty rules (nothing is invented):

* ``generic_name`` is derived deterministically from the composition salts.
* ``category`` comes from the Jan Aushadhi ``group_name`` for mapped
  salt_keys, otherwise the explicit placeholder ``Uncategorized``.
* ``rx_required``: no dataset in this repo provides Rx status (every
  salt_key is in ``rx_flags_needed.csv``). Supply a pharmacist-confirmed
  ``--rx-map salt_key,rx_required,schedule`` CSV to override per salt_key.
  Unknown salt_keys use ``--unknown-rx`` (default ``true``, the safe
  direction for gating; ``exclude`` drops the row instead).
* ``is_jan_aushadhi`` is set from the mapped Jan Aushadhi salt_keys; the
  source column is always ``false`` upstream.

Filtering mirrors the importer: discontinued rows, empty strength,
``form == "other"``, non-positive/unparsable MRP, missing required metadata
and duplicate ``(brand, strength, form, pack_size)`` keys are dropped and
counted in the printed QA report. ``--limit`` (default 10000, 0 = all)
evenly samples across salt_keys for a curated first slice; increase it
only after search p95 has been measured on representative data.
"""

import argparse
import csv
import json
import re
import sys
from collections import Counter
from decimal import Decimal, InvalidOperation
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

FIELDS = ["medicine_id", "brand", "generic_name", "composition", "strength", "form",
          "pack_size", "manufacturer", "category", "rx_required", "mrp", "schedule",
          "barcode", "is_jan_aushadhi"]


def norm(value):
    return re.sub(r"\s+", " ", (value or "").strip().lower())


def load_jan_map(path):
    """Return ({salt_key: group_name}, {mapped salt_key}) from a Jan map CSV."""
    groups, salts = {}, set()
    if not path:
        return groups, salts
    with path.open(newline="") as handle:
        for row in csv.DictReader(handle):
            key = (row.get("salt_key") or "").strip()
            if key and row.get("status") == "mapped":
                salts.add(key)
                if key not in groups and (row.get("group_name") or "").strip():
                    groups[key] = row["group_name"].strip()
    return groups, salts


def load_rx_map(path):
    """Return {salt_key: (rx_required_bool, schedule)}; blank flags are ignored."""
    result = {}
    if not path:
        return result
    with path.open(newline="") as handle:
        for row in csv.DictReader(handle):
            key = (row.get("salt_key") or "").strip()
            flag = (row.get("rx_required") or "").strip().lower()
            if not key or flag not in ("true", "false"):
                continue
            result[key] = (flag == "true", (row.get("schedule") or "").strip() or None)
    return result


def sample_evenly(rows, limit):
    """Deterministic spread sample: round-robin across salt_keys.

    Salts are visited in evenly spaced (sorted) order and one row per salt
    is taken per round, so a limited slice covers as many distinct salts
    as possible instead of stride-picking through salt-sorted rows.
    """
    if not limit or limit >= len(rows):
        return rows
    groups = {}
    for row in sorted(rows, key=lambda r: (r["_salt_key"], r["brand"], r["form"], r["pack_size"])):
        groups.setdefault(row["_salt_key"], []).append(row)
    salts = sorted(groups)
    if len(salts) > limit:
        step = len(salts) / limit
        salts = [salts[int(i * step)] for i in range(limit)]
    picked, depth = [], 0
    while len(picked) < limit:
        progressed = False
        for salt in salts:
            if depth < len(groups[salt]):
                picked.append(groups[salt][depth])
                progressed = True
                if len(picked) == limit:
                    break
        if not progressed:
            break
        depth += 1
    return picked


def force_include(all_rows, selected, include_ids):
    """Append rows whose medicine_id is in include_ids but not yet selected.

    Used for demo offers (Step 4): their medicine_ids are deterministic
    upstream UUIDs, so the curated slice sampler must not drop the
    exact medicines the offers reference — otherwise batches would point
    at medicines that were never loaded. Returns (rows, appended_count).
    """
    if not include_ids:
        return selected, 0
    selected_ids = {r["medicine_id"] for r in selected}
    extras = [r for r in all_rows
              if r["medicine_id"] in include_ids and r["medicine_id"] not in selected_ids]
    return selected + extras, len(extras)


def build_rows(rows, rx_map=None, jan_groups=None, jan_salts=None, unknown_rx="true"):
    """Filter/transform source rows. Returns (prepared_rows, Counter stats)."""
    rx_map = rx_map or {}
    jan_groups = jan_groups or {}
    jan_salts = jan_salts or set()
    stats, prepared, seen = Counter(), [], set()
    stats["input_rows"] = len(rows)
    for row in rows:
        if (row.get("is_discontinued") or "").strip().lower() == "true":
            stats["discontinued"] += 1
            continue
        if (row.get("form") or "").strip().lower() == "other":
            stats["form_other"] += 1
            continue
        if not (row.get("strength") or "").strip():
            stats["missing_strength"] += 1
            continue
        try:
            mrp = Decimal((row.get("mrp") or "").strip())
            if mrp <= 0:
                raise InvalidOperation
        except InvalidOperation:
            stats["bad_mrp"] += 1
            continue
        required = {k: (row.get(k) or "").strip()
                    for k in ("brand", "pack_size", "manufacturer", "salt_key")}
        try:
            composition = json.loads(row.get("composition") or "")
            salts = [c["salt"] for c in composition]
        except (ValueError, TypeError, KeyError):
            stats["bad_composition"] += 1
            continue
        if not salts or any(not v for v in required.values()):
            stats["missing_metadata"] += 1
            continue
        key = (norm(required["brand"]), norm(row["strength"]), norm(row["form"]),
               required["pack_size"])
        if key in seen:
            stats["duplicates"] += 1
            continue
        seen.add(key)
        salt_key = required["salt_key"]
        if salt_key in rx_map:
            rx_required, schedule = rx_map[salt_key]
            stats["rx_from_map"] += 1
        elif unknown_rx == "exclude":
            stats["rx_unknown_excluded"] += 1
            continue
        else:
            rx_required, schedule = unknown_rx == "true", None
            stats["rx_unknown_defaulted"] += 1
        category = jan_groups.get(salt_key, "Uncategorized")
        if category == "Uncategorized":
            stats["category_uncategorized"] += 1
        prepared.append({
            "_salt_key": salt_key,
            "medicine_id": (row.get("medicine_id") or "").strip(),
            "brand": required["brand"],
            "generic_name": " + ".join(s.strip() for s in salts),
            "composition": row["composition"],
            "strength": row["strength"].strip(),
            "form": row["form"].strip(),
            "pack_size": required["pack_size"],
            "manufacturer": required["manufacturer"],
            "category": category,
            "rx_required": "true" if rx_required else "false",
            "mrp": (row.get("mrp") or "").strip(),
            "schedule": schedule or "",
            "barcode": "",
            "is_jan_aushadhi": "true" if salt_key in jan_salts else "false",
        })
    return prepared, stats


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path,
                        default=ROOT / "services/api/data_out/medicine_normalized.csv")
    parser.add_argument("--jan-map", type=Path,
                        default=ROOT / "services/api/data_out/jan_aushadhi_map.csv")
    parser.add_argument("--rx-map", type=Path, default=None,
                        help="Pharmacist-confirmed salt_key,rx_required,schedule CSV")
    parser.add_argument("--out", type=Path, default=ROOT / "db/seed/catalog_prepared.csv")
    parser.add_argument("--limit", type=int, default=10000,
                        help="Curated slice size; 0 = all clean rows")
    parser.add_argument("--unknown-rx", choices=("true", "false", "exclude"), default="true",
                        help="Flag for salt_keys absent from --rx-map (default: true)")
    parser.add_argument("--include-medicines", type=Path, default=None,
                        help="CSV with a medicine_id column (e.g. demo offers); "
                             "those clean rows are force-included in the slice")
    args = parser.parse_args()

    with args.input.open(newline="") as handle:
        rows = list(csv.DictReader(handle))
    jan_groups, jan_salts = load_jan_map(args.jan_map)
    rx_map = load_rx_map(args.rx_map)
    prepared, stats = build_rows(rows, rx_map, jan_groups, jan_salts, args.unknown_rx)
    prepared_all, prepared = prepared, sample_evenly(prepared, args.limit)
    include_ids = set()
    if args.include_medicines:
        with args.include_medicines.open(newline="") as handle:
            include_ids = {(r.get("medicine_id") or "").strip()
                           for r in csv.DictReader(handle)} - {""}
    prepared, forced_included = force_include(prepared_all, prepared, include_ids)
    output_salt_keys = len({row["_salt_key"] for row in prepared})
    for row in prepared:
        del row["_salt_key"]
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(prepared)
    report = {
        "source": str(args.input), "out": str(args.out),
        "output_rows": len(prepared), "limit": args.limit or "all",
        "filters": dict(sorted(stats.items())),
        "output_salt_keys": output_salt_keys,
        "jan_aushadhi_rows": sum(1 for r in prepared if r["is_jan_aushadhi"] == "true"),
        "uncategorized_rows": sum(1 for r in prepared if r["category"] == "Uncategorized"),
        "rx_map_salt_keys": len(rx_map), "unknown_rx_policy": args.unknown_rx,
        "include_medicine_ids": len(include_ids), "forced_included_rows": forced_included,
        "note": "Dry-run file only; load via import_catalog.py --commit. "
                "Rx flags for unknown salt_keys are NOT sourced data.",
    }
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
