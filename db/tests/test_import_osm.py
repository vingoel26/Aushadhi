# Owner: Anjali (P1 / OSM store import tests)
"""Unit tests for db/seed/import_osm.py loaders; no database required."""
import csv
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "seed"))
from import_osm import load_csv_rows, load_json_rows  # noqa: E402

FIELDS = ["store_id", "name", "amenity", "address", "city", "pincode", "phone",
          "hours", "lat", "lng", "source", "verified"]


def write_csv(path, rows):
    with path.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(rows)
    return path


def csv_row(**over):
    base = {"store_id": "00000000-0000-4000-8000-000000000001", "name": "shakun medical store",
            "amenity": "pharmacy", "address": "", "city": "lucknow", "pincode": "226001",
            "phone": "", "hours": "", "lat": "26.87", "lng": "80.95",
            "source": "osm", "verified": "false"}
    return {**base, **over}


def test_csv_defaults_pharmacies_only_and_forces_unverified(tmp_path):
    path = write_csv(tmp_path / "stores.csv", [
        csv_row(), csv_row(store_id="00000000-0000-4000-8000-000000000002",
                           amenity="hospital", verified="true"),
        csv_row(store_id="bad-id"), csv_row(name="", lat="26.8"),
        csv_row(store_id="00000000-0000-4000-8000-000000000003", lat="999")])
    rows, stats = load_csv_rows(path)
    assert len(rows) == 1 and rows[0]["address"] == "lucknow"  # city fallback
    assert stats["skipped_amenity_hospital"] == 1
    assert stats["skipped_invalid_store_id"] == 1
    assert stats["skipped_incomplete_or_invalid_coordinates"] == 2
    with_hospitals, _ = load_csv_rows(path, include_hospitals=True)
    assert len(with_hospitals) == 2  # verified=true row kept, inserted as false


def test_json_loader_unchanged(tmp_path):
    path = tmp_path / "overpass.json"
    path.write_text(json.dumps({"elements": [
        {"tags": {"amenity": "pharmacy", "name": "A Pharmacy", "phone": "123"},
         "lat": 26.8, "lon": 80.9},
        {"tags": {"amenity": "cafe", "name": "Cafe"}, "lat": 26.8, "lon": 80.9},
    ]}))
    rows, stats = load_json_rows(path)
    assert len(rows) == 1 and rows[0]["phone"] == "123" and rows[0]["store_id"] is None
    assert stats["skipped_non_pharmacy_or_incomplete"] == 1
