# Owner: Anjali (P1 / RPC performance harness tests)
"""Unit tests for scripts/perf_rpcs.py pure helpers; no database required."""
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from perf_rpcs import operations, percentile, seq_scan_relations, summarize  # noqa: E402


def test_percentile_nearest_rank():
    values = list(range(1, 101))
    assert percentile(values, 50) == 50
    assert percentile(values, 95) == 95
    assert percentile(values, 100) == 100
    assert percentile([7], 95) == 7
    with pytest.raises(ValueError):
        percentile([], 95)


def test_summarize_pass_fail_against_target():
    fast = summarize("search_medicines_empty_q", [10.0] * 20, 500.0)
    slow = summarize("search_medicines_empty_q", [600.0] * 20, 500.0)
    assert fast["pass"] is True and fast["p95_ms"] == 10.0
    assert slow["pass"] is False and slow["p95_ms"] == 600.0


def test_seq_scan_relations_walks_plan_tree():
    plan = {"Node Type": "Limit", "Plans": [
        {"Node Type": "Seq Scan", "Relation Name": "medicines"},
        {"Node Type": "Nested Loop", "Plans": [
            {"Node Type": "Index Scan", "Relation Name": "stores"}]}]}
    assert seq_scan_relations(plan) == ["medicines"]


def test_operations_cover_all_eight_public_rpcs():
    names = {name for name, _, _ in operations("00000000-0000-0000-0000-000000000001")}
    assert names == {"nearby_stores", "search_medicines_empty_q",
                     "search_medicines_text", "medicine_store_prices",
                     "generic_alternatives", "basket_candidates",
                     "deals_near", "categories"}
