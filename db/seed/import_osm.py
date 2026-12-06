# Owner: Anjali (P1 / OpenStreetMap store import, ODbL attribution)
"""Import pharmacy locations from OpenStreetMap; no marketplace scraping.

Two inputs:
* Overpass JSON export (``amenity=pharmacy`` elements), as before.
* P3's ``stores_osm.csv`` (Step 4): pharmacies only by default —
  its 266 hospitals are map test points, not pharmacies, and are
  skipped unless ``--include-hospitals`` is given. CSV ``store_id``
  values are preserved so demo offers keep resolving, and every row
  is inserted with ``verified=false`` regardless of the CSV flag:
  OSM presence is not verification (3–5 pilot shops are a gate).

Dry-run by default (prints a JSON QA report); ``--commit`` inserts
via ``DATABASE_ADMIN_URL``. Source: OpenStreetMap contributors, ODbL.
"""
import argparse
import csv
import json
import os
import uuid
from collections import Counter
from pathlib import Path

ATTRIBUTION = "Source: OpenStreetMap contributors, ODbL. Verify before marking verified."


def _valid_coords(row):
    try:
        lat, lng = float(row["lat"]), float(row["lng"])
    except (TypeError, ValueError):
        return False
    return -90 <= lat <= 90 and -180 <= lng <= 180


def load_json_rows(path):
    stats, rows = Counter(), []
    for element in json.loads(path.read_text()).get("elements", []):
        tags = element.get("tags", {})
        center = element.get("center", element)
        if tags.get("amenity") != "pharmacy" or not tags.get("name") or "lat" not in center:
            stats["skipped_non_pharmacy_or_incomplete"] += 1
            continue
        candidate = {"store_id": None, "name": tags["name"],
                     "address": tags.get("addr:street", "Location from OpenStreetMap"),
                     "city": "Lucknow", "pincode": tags.get("addr:postcode", ""),
                     "phone": tags.get("contact:phone", tags.get("phone", "")),
                     "hours": {}, "lat": center["lat"], "lng": center["lon"]}
        if not _valid_coords(candidate):
            stats["skipped_invalid_coordinates"] += 1
            continue
        rows.append(candidate)
    return rows, stats


def load_csv_rows(path, include_hospitals=False):
    stats, rows = Counter(), []
    with path.open(newline="") as handle:
        for row in csv.DictReader(handle):
            amenity = (row.get("amenity") or "").strip()
            allowed = {"pharmacy", "hospital"} if include_hospitals else {"pharmacy"}
            if amenity not in allowed:
                stats[f"skipped_amenity_{amenity or 'blank'}"] += 1
                continue
            if not (row.get("name") or "").strip() or not _valid_coords(row):
                stats["skipped_incomplete_or_invalid_coordinates"] += 1
                continue
            store_id = (row.get("store_id") or "").strip() or None
            if store_id:
                try:
                    uuid.UUID(store_id)
                except ValueError:
                    stats["skipped_invalid_store_id"] += 1
                    continue
            if (row.get("verified") or "").strip().lower() == "true":
                stats["csv_verified_true_forced_false"] += 1
            hours = {}
            raw_hours = (row.get("hours") or "").strip()
            if raw_hours:
                try:
                    parsed = json.loads(raw_hours)
                    if isinstance(parsed, dict):
                        hours = parsed
                    else:
                        stats["bad_hours_ignored"] += 1
                except ValueError:
                    stats["bad_hours_ignored"] += 1
            city = (row.get("city") or "").strip() or "Lucknow"
            rows.append({
                "store_id": store_id, "name": row["name"].strip(),
                "address": (row.get("address") or "").strip() or city,
                "city": city, "pincode": (row.get("pincode") or "").strip(),
                "phone": (row.get("phone") or "").strip(), "hours": hours,
                "lat": float(row["lat"]), "lng": float(row["lng"]),
            })
    return rows, stats


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("file", type=Path)
    parser.add_argument("--include-hospitals", action="store_true",
                        help="CSV only: also load hospitals (demo map points)")
    parser.add_argument("--commit", action="store_true")
    args = parser.parse_args()

    if args.file.suffix.lower() == ".csv":
        rows, stats = load_csv_rows(args.file, args.include_hospitals)
        fmt = "csv"
    else:
        rows, stats = load_json_rows(args.file)
        fmt = "overpass-json"
    print(json.dumps({"file": str(args.file), "format": fmt, "rows": len(rows),
                      "stats": dict(sorted(stats.items())),
                      "attribution": ATTRIBUTION}, indent=2))
    if args.commit:
        if not rows:
            raise SystemExit("nothing to commit")
        import psycopg

        with psycopg.connect(os.environ["DATABASE_ADMIN_URL"]) as db:
            with db.cursor() as cursor:
                if all(r["store_id"] for r in rows):
                    cursor.executemany(
                        "insert into public.stores(id,name,address,city,pincode,phone,hours,geog,source) "
                        "values(%s,%s,%s,%s,%s,%s,%s::jsonb,"
                        "extensions.st_setsrid(extensions.st_makepoint(%s,%s),4326),'osm') "
                        "on conflict (id) do nothing",
                        [(r["store_id"], r["name"], r["address"], r["city"], r["pincode"],
                          r["phone"], json.dumps(r["hours"]), r["lng"], r["lat"]) for r in rows])
                else:
                    cursor.executemany(
                        "insert into public.stores(name,address,city,pincode,phone,hours,geog,source) "
                        "values(%s,%s,%s,%s,%s,%s::jsonb,"
                        "extensions.st_setsrid(extensions.st_makepoint(%s,%s),4326),'osm')",
                        [(r["name"], r["address"], r["city"], r["pincode"], r["phone"],
                          json.dumps(r["hours"]), r["lng"], r["lat"]) for r in rows])
        print(f"Committed {len(rows)} stores (source='osm', verified=false).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
