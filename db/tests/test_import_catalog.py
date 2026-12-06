# Owner: Anjali (P1 / catalog importer tests)
"""Dry-run subprocess tests for db/seed/import_catalog.py; no database."""
import csv
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "db/seed/import_catalog.py"
FIELDS = ["brand", "generic_name", "composition", "strength", "form", "pack_size",
          "manufacturer", "category", "rx_required", "mrp"]


def write_catalog(path, rows, extra_field=False):
    fields = (["medicine_id"] + FIELDS) if extra_field else FIELDS
    with path.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)
    return path


def base_row(**over):
    row = {"brand": "azithral 500 tablet", "generic_name": "azithromycin",
           "composition": json.dumps([{"salt": "azithromycin", "strength": "500 mg"}]),
           "strength": "500 mg", "form": "tablet", "pack_size": "strip of 5 tablets",
           "manufacturer": "alembic", "category": "antibiotics",
           "rx_required": "true", "mrp": "132.36"}
    return {**row, **over}


def run_dry(path):
    result = subprocess.run(
        [sys.executable, str(SCRIPT), str(path), "--source", "test", "--licence", "test"],
        capture_output=True, text=True, check=False)
    return result, json.loads(result.stdout)


def test_valid_medicine_ids_accepted(tmp_path):
    path = write_catalog(tmp_path / "c.csv", [
        base_row(medicine_id="00000000-0000-4000-8000-000000000001")], extra_field=True)
    result, report = run_dry(path)
    assert result.returncode == 0 and report["valid"] == 1 and report["errors"] == []


def test_bad_and_duplicate_medicine_ids_are_row_errors(tmp_path):
    path = write_catalog(tmp_path / "c.csv", [
        base_row(medicine_id="not-a-uuid"),
        base_row(brand="x 500 tablet", medicine_id="00000000-0000-4000-8000-000000000001"),
        base_row(brand="y 500 tablet", medicine_id="00000000-0000-4000-8000-000000000001"),
    ], extra_field=True)
    result, report = run_dry(path)
    assert result.returncode == 1 and report["valid"] == 1
    assert len(report["errors"]) == 2


def test_file_without_medicine_id_column_unchanged(tmp_path):
    path = write_catalog(tmp_path / "c.csv", [base_row()])
    result, report = run_dry(path)
    assert result.returncode == 0 and report["valid"] == 1 and report["errors"] == []
