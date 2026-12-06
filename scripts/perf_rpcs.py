# Owner: Anjali (P1 / RPC performance measurement)
"""Measure public RPC latency against a loaded database (P1-6).

Runs each public RPC ``--runs`` times, reports p50/p95/max against the
PRD target (search RPC p95 < 500 ms), and captures one
``EXPLAIN (ANALYZE, BUFFERS)`` per RPC including any sequential scans so
hot spots are visible in the same report. Read-only: only SELECTs.

Needs a representative database (Step 1 slice + Step 4 stores/offers
loaded); numbers on the 3-medicine dev seed are not evidence.

    DATABASE_URL='postgresql://sasta_reader:…@127.0.0.1:54322/postgres' \
      .venv/bin/python scripts/perf_rpcs.py --runs 20

Exit codes: 0 = all p95 under target, 1 = target missed, 2 = setup error.
"""

import argparse
import json
import math
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LUCKNOW = {"lat": 26.8467, "lng": 80.9462, "radius_km": 10}


def percentile(values, pct):
    """Nearest-rank percentile; values must be non-empty."""
    if not values:
        raise ValueError("percentile of empty sequence")
    ordered = sorted(values)
    rank = max(1, math.ceil(pct / 100 * len(ordered)))
    return ordered[rank - 1]


def summarize(name, durations_ms, target_ms):
    if not durations_ms:
        raise ValueError("no durations")
    p95 = percentile(durations_ms, 95)
    return {"rpc": name, "runs": len(durations_ms),
            "min_ms": round(min(durations_ms), 2),
            "p50_ms": round(percentile(durations_ms, 50), 2),
            "p95_ms": round(p95, 2), "max_ms": round(max(durations_ms), 2),
            "target_ms": target_ms, "pass": p95 < target_ms}


def seq_scan_relations(plan):
    """All 'Relation Name' values under 'Seq Scan' nodes in an EXPLAIN plan."""
    found = []
    if isinstance(plan, dict):
        if plan.get("Node Type") == "Seq Scan" and plan.get("Relation Name"):
            found.append(plan["Relation Name"])
        for child in plan.get("Plans", []):
            found.extend(seq_scan_relations(child))
    return found


def operations(medicine_id):
    """(name, sql, params) for every public RPC at the Lucknow demo point."""
    lat, lng, radius = LUCKNOW["lat"], LUCKNOW["lng"], LUCKNOW["radius_km"]
    return [
        ("nearby_stores",
         "select * from public.nearby_stores(%s,%s,%s)", (lat, lng, radius)),
        ("search_medicines_empty_q",
         "select * from public.search_medicines('',%s,%s,%s,30)", (lat, lng, radius)),
        ("search_medicines_text",
         "select * from public.search_medicines('paracetamol',%s,%s,%s,30)", (lat, lng, radius)),
        ("medicine_store_prices",
         "select * from public.medicine_store_prices(%s,%s,%s,%s)",
         (medicine_id, lat, lng, radius)),
        ("generic_alternatives",
         "select * from public.generic_alternatives(%s,%s,%s,%s)",
         (medicine_id, lat, lng, radius)),
        ("basket_candidates",
         "select * from public.basket_candidates(%s,%s,%s,%s)",
         ([medicine_id], lat, lng, radius)),
        ("deals_near", "select * from public.deals_near(%s,%s,%s)", (lat, lng, radius)),
        ("categories", "select * from public.categories()", ()),
    ]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=int, default=20)
    parser.add_argument("--target-ms", type=float, default=500.0,
                        help="PRD p95 target for search RPCs")
    parser.add_argument("--url", default=os.environ.get("DATABASE_URL")
                        or os.environ.get("TEST_DATABASE_URL"))
    args = parser.parse_args()
    if not args.url:
        print(json.dumps({"error": "DATABASE_URL or TEST_DATABASE_URL is required",
                          "hint": "point this at a loaded local/staging database, "
                                  "never production"}), file=sys.stderr)
        return 2
    import psycopg

    results = []
    with psycopg.connect(args.url) as db:
        row = db.execute(
            "select count(*), "
            "(select id from public.medicines order by brand limit 1) "
            "from public.medicines").fetchone()
        if not row[1]:
            print(json.dumps({"error": "medicines table is empty; load the "
                            "Step 1 slice first (numbers on an empty catalog "
                            "are not evidence)"}), file=sys.stderr)
            return 2
        print(json.dumps({"medicines": row[0], "sample_medicine_id": str(row[1])}),
              file=sys.stderr)
        for name, sql, params in operations(row[1]):
            durations = []
            for _ in range(args.runs):
                start = time.perf_counter()
                db.execute(sql, params).fetchall()
                durations.append((time.perf_counter() - start) * 1000)
            plan = db.execute(f"explain (analyze, buffers, format json) {sql}",
                              params).fetchone()[0]
            summary = summarize(name, durations, args.target_ms)
            summary["explain_ms"] = round(plan[0]["Execution Time"], 2)
            summary["seq_scans"] = seq_scan_relations(plan[0]["Plan"])
            results.append(summary)
    print(json.dumps({"target_ms": args.target_ms, "runs_each": args.runs,
                      "results": results,
                      "all_pass": all(r["pass"] for r in results)}, indent=2))
    return 0 if all(r["pass"] for r in results) else 1


if __name__ == "__main__":
    sys.exit(main())
