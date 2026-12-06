# Owner: Anjali (P1 / catalog preparation tests)
"""Unit tests for db/seed/prepare_catalog.py; no database required."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "seed"))
from prepare_catalog import build_rows, force_include, sample_evenly  # noqa: E402


def row(**over):
    base = {
        "medicine_id": "00000000-0000-4000-8000-000000000001",
        "brand": "azithral 500 tablet",
        "composition": json.dumps([{"salt": "azithromycin", "strength": "500 mg"}]),
        "salt_key": "azithromycin:500mg",
        "strength": "500 mg", "form": "tablet",
        "pack_size": "strip of 5 tablets", "manufacturer": "alembic",
        "mrp": "132.36", "is_discontinued": "false",
    }
    return {**base, **over}


def test_filters_discontinued_other_and_missing_strength():
    prepared, stats = build_rows([
        row(), row(is_discontinued="true"), row(brand="x", form="other"),
        row(brand="y", strength=""), row(brand="z", mrp="0"),
    ])
    assert len(prepared) == 1
    assert stats["discontinued"] == stats["form_other"] == 1
    assert stats["missing_strength"] == stats["bad_mrp"] == 1


def test_generic_category_jan_and_rx_defaults():
    prepared, stats = build_rows(
        [row()], jan_groups={"azithromycin:500mg": "antibiotics"},
        jan_salts={"azithromycin:500mg"})
    (item,) = prepared
    assert item["medicine_id"] == "00000000-0000-4000-8000-000000000001"
    assert item["generic_name"] == "azithromycin"
    assert item["category"] == "antibiotics"
    assert item["is_jan_aushadhi"] == "true"
    assert item["rx_required"] == "true"  # safe default for unknown Rx
    assert stats["rx_unknown_defaulted"] == 1


def test_rx_map_overrides_and_exclude_drops_unknown():
    override, _ = build_rows([row()], rx_map={"azithromycin:500mg": (False, None)})
    assert override[0]["rx_required"] == "false"
    dropped, stats = build_rows([row()], unknown_rx="exclude")
    assert dropped == [] and stats["rx_unknown_excluded"] == 1


def test_duplicate_key_dropped():
    prepared, stats = build_rows([row(), row()])
    assert len(prepared) == 1 and stats["duplicates"] == 1


def test_uncategorized_when_no_jan_group():
    prepared, _ = build_rows([row()])
    assert prepared[0]["category"] == "Uncategorized"


def test_force_include_appends_only_missing_offer_medicines():
    selected, _ = build_rows([row()])
    other, _ = build_rows([row(medicine_id="00000000-0000-4000-8000-000000000002",
                              brand="other 500 tablet")])
    merged, appended = force_include(
        selected + other, selected,
        {"00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"})
    assert appended == 1 and len(merged) == 2
    merged, appended = force_include(selected + other, selected, set())
    assert appended == 0 and len(merged) == 1


def test_sample_evenly_is_deterministic_and_spreads_salts():
    rows = [{"_salt_key": f"s{i % 5}", "brand": f"b{i}", "form": "tablet",
             "pack_size": "p"} for i in range(100)]
    picked = sample_evenly(rows, 10)
    assert picked == sample_evenly(rows, 10)
    assert len({r["brand"] for r in picked}) == 10
