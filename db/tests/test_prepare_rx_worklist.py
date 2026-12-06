# Owner: Anjali (P1 / Rx flag worklist tests)
"""Unit tests for db/seed/prepare_rx_worklist.py; no database required."""
import csv
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "seed"))
from prepare_rx_worklist import build_worklist, derive_salt_key, validate_map  # noqa: E402


def catalog_row(brand="azithral 500 tablet", composition=None, **over):
    base = {
        "brand": brand,
        "composition": json.dumps(composition or [{"salt": "azithromycin", "strength": "500 mg"}]),
        "strength": "500 mg", "form": "tablet",
    }
    return {**base, **over}


def test_derive_salt_key_matches_importer_algorithm():
    assert derive_salt_key(catalog_row()) == "azithromycin:500mg"
    multi = catalog_row(composition=[
        {"salt": "Clavulanic Acid", "strength": "125 mg"},
        {"salt": "amoxycillin", "strength": "500 mg"}])
    assert derive_salt_key(multi) == "amoxycillin:500mg|clavulanic acid:125mg"
    assert derive_salt_key({"salt_key": "x:1mg", "composition": "bad"}) == "x:1mg"
    assert derive_salt_key({"composition": "not json"}) == ""


def test_worklist_unique_sorted_with_examples_and_reason():
    rows = [catalog_row(), catalog_row(brand="other brand"),  # same salt_key
            catalog_row(brand="paracetamol 650", composition=[
                {"salt": "paracetamol", "strength": "650 mg"}], strength="650 mg")]
    worklist, stats = build_worklist(rows, reasons={"paracetamol:650mg": "pharmacist to confirm"})
    assert [r["salt_key"] for r in worklist] == ["azithromycin:500mg", "paracetamol:650mg"]
    assert worklist[0]["example_brand"] == "azithral 500 tablet"
    assert worklist[0]["rx_required"] == "" and stats["pending"] == 2
    assert worklist[1]["reason"] == "pharmacist to confirm"


def test_preserved_flags_survive_regeneration():
    preserved = {"azithromycin:500mg": (False, None)}
    worklist, stats = build_worklist([catalog_row()], preserved=preserved)
    assert worklist[0]["rx_required"] == "false"
    assert stats["preserved_filled"] == 1 and stats["pending"] == 0


def test_validate_detects_invalid_and_duplicate_but_not_blank(tmp_path):
    path = tmp_path / "rx.csv"
    with path.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=["salt_key", "rx_required", "schedule"])
        writer.writeheader()
        writer.writerow({"salt_key": "a:1mg", "rx_required": "false", "schedule": ""})
        writer.writerow({"salt_key": "b:2mg", "rx_required": "", "schedule": ""})
        writer.writerow({"salt_key": "a:1mg", "rx_required": "maybe", "schedule": ""})
    report = validate_map(path, allowed_salts={"a:1mg", "b:2mg"})
    assert report["rows"] == 3 and report["filled"] == 1 and report["blank"] == 1
    assert report["duplicates"] == ["a:1mg"]
    assert report["invalid"] and report["valid_format"] is False
