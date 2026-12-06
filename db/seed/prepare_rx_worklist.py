# Owner: Anjali (P1 / Rx flag worklist)
"""Build the pharmacist Rx-flag worklist for the prepared catalog slice (P1-3).

No dataset in this repo provides prescription status: every salt_key in
``medicine_normalized.csv`` is listed in ``rx_flags_needed.csv`` with empty
flags. Guessing ``rx_required`` would be inventing clinical data, so this
script emits one fillable row per salt_key *in the Step 1 prepared slice*
(``db/seed/catalog_prepared.csv``), with an example brand/strength/form from
the slice to help the pharmacist identify each salt.

Fill ``rx_required`` (``true``/``false``) and optionally ``schedule``, then:

1. Validate:  ``prepare_rx_worklist.py --validate db/seed/rx_worklist.csv``
2. Rebuild:   ``prepare_catalog.py --rx-map db/seed/rx_worklist.csv``
   (blank rows are ignored by the loader and fall back to --unknown-rx.)

Re-running generation preserves flags already filled in the existing
worklist file, so pharmacist work is never wiped by a rerun.
"""

import argparse
import csv
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FIELDS = ["salt_key", "example_brand", "example_strength", "example_form",
          "rx_required", "schedule", "reason"]
DEFAULT_REASON = "no dataset provides Rx status; P1 must set rx_required/schedule"


def derive_salt_key(row):
    """salt_key column if present, else recompute exactly as the importer does.

    prepare_catalog.py output deliberately omits salt_key (the importer
    recomputes it from composition), so mirror import_catalog.py here:
    sorted ``salt:strength`` pairs, whitespace removed, joined by ``|``.
    """
    key = (row.get("salt_key") or "").strip()
    if key:
        return key
    try:
        composition = json.loads(row.get("composition") or "")
        parts = sorted(
            f"{re.sub(r'\\s+', ' ', c['salt'].strip().lower())}:"
            f"{re.sub(r'\\s+', ' ', c['strength'].strip().lower()).replace(' ', '')}"
            for c in composition)
    except (ValueError, TypeError, KeyError):
        return ""
    return "|".join(parts)


def load_reasons(path):
    """Return {salt_key: reason} from rx_flags_needed.csv ({} if absent)."""
    reasons = {}
    if path and path.exists():
        with path.open(newline="") as handle:
            for row in csv.DictReader(handle):
                key = (row.get("salt_key") or "").strip()
                if key:
                    reasons[key] = (row.get("reason") or "").strip() or DEFAULT_REASON
    return reasons


def load_filled(path):
    """Return {salt_key: (rx_bool, schedule)} for valid filled rows only."""
    filled = {}
    if path and path.exists():
        with path.open(newline="") as handle:
            for row in csv.DictReader(handle):
                key = (row.get("salt_key") or "").strip()
                flag = (row.get("rx_required") or "").strip().lower()
                if key and flag in ("true", "false"):
                    filled[key] = (flag == "true",
                                   (row.get("schedule") or "").strip() or None)
    return filled


def build_worklist(catalog_rows, reasons=None, preserved=None):
    """One sorted, unique row per salt_key in the prepared slice."""
    reasons = reasons or {}
    preserved = preserved or {}
    stats, by_salt = Counter(), {}
    for row in catalog_rows:
        key = derive_salt_key(row)
        if not key:
            stats["catalog_rows_without_salt_key"] += 1
            continue
        by_salt.setdefault(key, row)
    worklist = []
    for key in sorted(by_salt):
        example = by_salt[key]
        rx_required, schedule = "", ""
        if key in preserved:
            flag, sched = preserved[key]
            rx_required, schedule = ("true" if flag else "false"), sched or ""
            stats["preserved_filled"] += 1
        worklist.append({
            "salt_key": key,
            "example_brand": (example.get("brand") or "").strip(),
            "example_strength": (example.get("strength") or "").strip(),
            "example_form": (example.get("form") or "").strip(),
            "rx_required": rx_required,
            "schedule": schedule,
            "reason": reasons.get(key, DEFAULT_REASON),
        })
    stats["salts"] = len(worklist)
    stats["pending"] = len(worklist) - stats["preserved_filled"]
    return worklist, stats


def validate_map(path, allowed_salts=None):
    """Strict report for a filled (or partly filled) rx-map/worklist CSV."""
    report = {"file": str(path), "rows": 0, "filled": 0, "blank": 0,
              "invalid": [], "duplicates": [], "extra_salts": 0}
    seen = set()
    with path.open(newline="") as handle:
        for line, row in enumerate(csv.DictReader(handle), 2):
            report["rows"] += 1
            key = (row.get("salt_key") or "").strip()
            flag = (row.get("rx_required") or "").strip().lower()
            if not key:
                report["invalid"].append({"line": line, "error": "missing salt_key"})
                continue
            if key in seen:
                report["duplicates"].append(key)
            seen.add(key)
            if allowed_salts is not None and key not in allowed_salts:
                report["extra_salts"] += 1
            if flag == "":
                report["blank"] += 1
            elif flag in ("true", "false"):
                report["filled"] += 1
            else:
                report["invalid"].append(
                    {"line": line, "salt_key": key,
                     "error": f"rx_required must be true/false/blank, got {flag!r}"})
    report["valid_format"] = not report["invalid"] and not report["duplicates"]
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--catalog", type=Path,
                        default=ROOT / "db/seed/catalog_prepared.csv",
                        help="Prepared slice from prepare_catalog.py")
    parser.add_argument("--rx-needed", type=Path,
                        default=ROOT / "services/api/data_out/rx_flags_needed.csv")
    parser.add_argument("--out", type=Path, default=ROOT / "db/seed/rx_worklist.csv")
    parser.add_argument("--validate", type=Path, default=None,
                        help="Validate this rx-map/worklist CSV and exit")
    args = parser.parse_args()

    if not args.catalog.exists():
        print(json.dumps({"error": f"catalog not found: {args.catalog}",
                          "hint": "run db/seed/prepare_catalog.py first"}), file=sys.stderr)
        return 2
    with args.catalog.open(newline="") as handle:
        catalog_rows = list(csv.DictReader(handle))
    allowed_salts = {derive_salt_key(r) for r in catalog_rows} - {""}

    if args.validate:
        report = validate_map(args.validate, allowed_salts)
        print(json.dumps(report, indent=2))
        return 0 if report["valid_format"] else 1

    preserved = load_filled(args.out)  # never wipe pharmacist-filled flags
    worklist, stats = build_worklist(catalog_rows, load_reasons(args.rx_needed), preserved)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(worklist)
    print(json.dumps({
        "out": str(args.out), "catalog": str(args.catalog),
        "stats": dict(sorted(stats.items())),
        "next": "fill rx_required/schedule, validate with --validate, "
                "then rebuild via prepare_catalog.py --rx-map " + str(args.out),
    }, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
