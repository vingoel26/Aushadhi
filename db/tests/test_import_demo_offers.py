# Owner: Anjali (P1 / demo offers loader tests)
"""Unit tests for db/seed/import_demo_offers.py; no database required."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "seed"))
from import_demo_offers import build_batches  # noqa: E402

STORE = "00000000-0000-4000-8000-0000000000aa"
MED = "00000000-0000-4000-8000-0000000000bb"


def offer(**over):
    base = {"source": "demo", "store_id": STORE, "medicine_id": MED,
            "price": "14.00", "mrp": "20.00", "qty": "20", "availability": "in_stock"}
    return {**base, **over}


def test_builds_batch_with_derived_purchase_price_and_stable_id():
    batches, stats = build_batches([offer()], {STORE}, {MED}, expiry="2027-01-01")
    (batch,) = batches
    assert batch["batch_no"] == "DEMO-0001"
    assert batch["purchase_price"] == "11.20" and batch["selling_price"] == "14.00"
    assert batch["expiry_date"] == "2027-01-01" and batch["_qty"] == 20
    again, _ = build_batches([offer()], {STORE}, {MED}, expiry="2027-01-01")
    assert again[0]["id"] == batch["id"]  # deterministic across runs
    assert stats["batches"] == 1


def test_skips_unknown_refs_invalid_and_duplicates():
    batches, stats = build_batches([
        offer(),
        offer(store_id="00000000-0000-4000-8000-0000000000cc"),      # unknown store
        offer(medicine_id="00000000-0000-4000-8000-0000000000dd"),   # not in catalog
        offer(price="25.00"),                                         # price > mrp
        offer(),                                                      # duplicate pair
        offer(source="osm", medicine_id=MED),                         # non-demo
    ], {STORE}, {MED}, expiry="2027-01-01")
    assert len(batches) == 1
    assert stats["skipped_unknown_store"] == 1
    assert stats["skipped_medicine_not_in_catalog"] == 1
    assert stats["skipped_invalid_qty_or_price"] == 1
    assert stats["skipped_duplicate_store_medicine"] == 1
    assert stats["skipped_non_demo_source"] == 1


def test_zero_qty_is_out_of_stock_not_invalid():
    batches, stats = build_batches([offer(qty="0", availability="out_of_stock")],
                                   {STORE}, {MED}, expiry="2027-01-01")
    assert batches == [] and stats["skipped_out_of_stock"] == 1
    assert stats["skipped_invalid_qty_or_price"] == 0


def test_availability_mismatch_counted_qty_remains_truth():
    _, stats = build_batches([offer(qty="10", availability="low")],
                             {STORE}, {MED}, expiry="2027-01-01")
    assert stats["availability_column_mismatch"] == 1
