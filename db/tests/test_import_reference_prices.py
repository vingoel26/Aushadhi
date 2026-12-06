# Owner: Anjali (P1 / reference price import tests)
"""Unit tests for db/seed/import_reference_prices.py; no database required."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "seed"))
from import_reference_prices import build_rows, coverage  # noqa: E402


def row(**over):
    base = {"drug_code": "3", "salt_key": "pregabalin:75mg", "mrp": "22.69",
            "unit_size": "10's", "status": "mapped"}
    return {**base, **over}


def test_filters_unmatched_and_bad_mrp():
    prepared, stats, _ = build_rows([
        row(), row(drug_code="9", status="unmatched"),
        row(drug_code="10", mrp=""), row(drug_code="11", mrp="0.00"),
        row(drug_code="12", salt_key=""), row(drug_code="13", mrp="abc"),
    ], as_of="2025-12-31")
    assert len(prepared) == 1
    assert stats["skipped_unmatched"] == 1
    assert stats["skipped_missing_or_bad_mrp"] == 3
    assert stats["skipped_missing_salt_key"] == 1


def test_conflicting_mrp_preserved_and_reported():
    prepared, stats, conflicts = build_rows([
        row(), row(drug_code="599", mrp="24.96"),
    ], as_of="2025-12-31")
    assert len(prepared) == 2  # neither row silently dropped
    assert stats["salt_keys_conflicting_mrp"] == 1
    assert conflicts[0]["salt_key"] == "pregabalin:75mg"
    assert {e["mrp"] for e in conflicts[0]["entries"]} == {"22.69", "24.96"}
    assert "Drug Code 599" in prepared[1]["source"]


def test_exact_duplicate_drug_row_deduped():
    prepared, stats, _ = build_rows([row(), row(), row(drug_code="599")], as_of="2025-12-31")
    assert len(prepared) == 2 and stats["duplicate_drug_rows"] == 1


def test_source_and_as_of_fields():
    prepared, _, _ = build_rows([row(unit_size=" 10's ")], as_of="2025-12-31")
    (item,) = prepared
    assert item["ceiling_price"] == "22.69" and item["as_of"] == "2025-12-31"
    assert "Drug Code 3" in item["source"] and "unit: 10's" in item["source"]


def test_coverage_counts():
    result = coverage({"a:1mg", "b:2mg", "z:9mg"}, {"a:1mg", "c:3mg"})
    assert result == {"catalog_salts": 2, "catalog_salts_with_reference_price": 1,
                      "catalog_salts_without_reference_price": 1,
                      "reference_salts_not_in_catalog": 2}
