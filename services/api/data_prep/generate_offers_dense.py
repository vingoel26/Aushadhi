#!/usr/bin/env python3
"""Generate dense synthetic stock offers for real OSM pharmacy stores in Lucknow.

Stores and medicine IDs are taken verbatim from the existing data_out files;
only stock quantities and prices are fabricated, and every output row is
labelled ``source="demo"``.  The generator is fully deterministic:
``random.Random(42)`` with the same inputs always yields the same output.

Inputs (read-only):
  services/api/data_out/stores_osm.csv
  services/api/data_out/medicine_normalized.csv

Output:
  services/api/data_out/offers_dense.csv
  header: source,store_id,medicine_id,price,mrp,qty,availability,distance_km
"""
import argparse
import csv
import json
import math
import random
from collections import Counter
from pathlib import Path

SEED = 42
CENTER_LAT, CENTER_LNG = 26.8467, 80.9462
TARGET_MEDICINES = 150
MIN_PER_STORE = 60
STOCK_FRACTION = 0.80

# Common generics to force-include (one each, if present among eligible rows).
# The alias covers the "amoxycillin" spelling used in this catalog's salt_key.
COMMON_GENERICS = [
    ("paracetamol", ("paracetamol",)),
    ("amoxicillin", ("amoxicillin", "amoxycillin")),
    ("cetirizine", ("cetirizine",)),
    ("omeprazole", ("omeprazole",)),
    ("diclofenac", ("diclofenac",)),
    ("metformin", ("metformin",)),
    ("azithromycin", ("azithromycin",)),
    ("ibuprofen", ("ibuprofen",)),
]

QTY_CHOICES = [0, 2, 5, 10, 15, 25, 40]
QTY_WEIGHTS = [5, 10, 15, 25, 20, 15, 10]

FIELDS = ["source", "store_id", "medicine_id", "price", "mrp", "qty",
          "availability", "distance_km"]


def default_out_dir():
    """data_out/ next to this script's package, else under the CWD."""
    beside_script = Path(__file__).resolve().parents[1] / "data_out"
    if (beside_script / "stores_osm.csv").exists():
        return beside_script
    cwd_candidate = Path.cwd() / "services" / "api" / "data_out"
    if (cwd_candidate / "stores_osm.csv").exists():
        return cwd_candidate
    return beside_script


def read_csv(path):
    with Path(path).open(newline="", encoding="utf-8") as handle:
        return list(csv.DictReader(handle))


def parse_float(value):
    try:
        return float(str(value).replace("₹", "").replace(",", "").strip())
    except (TypeError, ValueError):
        return None


def is_true(value):
    return str(value or "").strip().lower() in {"true", "1", "yes", "t", "y"}


def haversine_km(lat1, lng1, lat2, lng2):
    a, b = math.radians(lat1), math.radians(lat2)
    h = (math.sin((b - a) / 2) ** 2
         + math.cos(a) * math.cos(b)
         * math.sin(math.radians(lng2 - lng1) / 2) ** 2)
    return 6371 * 2 * math.asin(min(1, math.sqrt(h)))


def availability_for(qty):
    if qty == 0:
        return "out_of_stock"
    if qty <= 5:
        return "low"
    return "in_stock"


def is_single_salt(row):
    """Single-salt iff salt_key has no '|' and composition (if parsable) has 1 entry."""
    salt_key = (row.get("salt_key") or "").strip()
    if not salt_key or "|" in salt_key:
        return False
    composition = (row.get("composition") or "").strip()
    if composition:
        try:
            parsed = json.loads(composition)
        except (ValueError, TypeError):
            parsed = None
        if isinstance(parsed, list) and len(parsed) != 1:
            return False
    return True


def generic_haystack(row):
    parts = [row.get(k) or "" for k in ("generic_name", "salt_key", "composition")]
    return " ".join(parts).lower()


def pick_stores(store_rows):
    """All amenity=pharmacy stores; top up with pharmacy-named hospitals if <10."""
    seen = set()
    usable = []
    for row in store_rows:
        store_id = (row.get("store_id") or "").strip()
        lat, lng = parse_float(row.get("lat")), parse_float(row.get("lng"))
        if not store_id or store_id in seen or lat is None or lng is None:
            continue
        if not (-90 <= lat <= 90 and -180 <= lng <= 180):
            continue
        seen.add(store_id)
        usable.append(row)

    pharmacies = [r for r in usable if (r.get("amenity") or "").strip() == "pharmacy"]
    stores = list(pharmacies)
    if len(stores) < 10:
        for row in usable:
            if len(stores) >= 25:
                break
            if (row.get("amenity") or "").strip() == "hospital" \
                    and "pharmacy" in (row.get("name") or "").lower() \
                    and row not in stores:
                stores.append(row)
    return stores


def pick_medicines(medicine_rows):
    """150 eligible medicines: common generics first, then Random(42) shuffle."""
    eligible = []
    seen_ids = set()
    for row in medicine_rows:
        medicine_id = (row.get("medicine_id") or "").strip()
        if not medicine_id or medicine_id in seen_ids:
            continue
        mrp = parse_float(row.get("mrp"))
        if mrp is None or not (5 <= mrp <= 2000):
            continue
        if (row.get("form") or "").strip().lower() not in {"tablet", "capsule", "syrup"}:
            continue
        if is_true(row.get("is_discontinued")):
            continue
        if not is_single_salt(row):
            continue
        seen_ids.add(medicine_id)
        eligible.append(row)

    shuffled = list(eligible)
    random.Random(SEED).shuffle(shuffled)

    selected, selected_ids = [], set()
    # Include one medicine per common generic (first hit in shuffled order).
    for _generic, aliases in COMMON_GENERICS:
        for row in shuffled:
            if row["medicine_id"] in selected_ids:
                continue
            haystack = generic_haystack(row)
            if any(alias in haystack for alias in aliases):
                selected.append(row)
                selected_ids.add(row["medicine_id"])
                break
    # Fill the rest from the shuffled eligible list.
    for row in shuffled:
        if len(selected) >= TARGET_MEDICINES:
            break
        if row["medicine_id"] not in selected_ids:
            selected.append(row)
            selected_ids.add(row["medicine_id"])
    return selected, len(eligible)


def build_stock(stores_sorted, medicine_ids, rng):
    """store_id -> set(medicine_id), ~80% per store, with density floors enforced."""
    target = max(MIN_PER_STORE, round(STOCK_FRACTION * len(medicine_ids)))
    target = min(target, len(medicine_ids))
    stock = {}
    for store in stores_sorted:
        stock[store["store_id"]] = set(rng.sample(list(medicine_ids), target))

    # Floor 1: at least MIN_PER_STORE medicines per store.
    for store_id, meds in stock.items():
        if len(meds) < MIN_PER_STORE:
            missing = [m for m in medicine_ids if m not in meds]
            meds.update(rng.sample(missing, MIN_PER_STORE - len(meds)))

    # Floor 2: every medicine stocked by at least 60% of stores.
    n_stores = len(stores_sorted)
    min_coverage = math.ceil(0.60 * n_stores)
    coverage = Counter()
    for meds in stock.values():
        coverage.update(meds)
    for medicine_id in medicine_ids:
        if coverage[medicine_id] >= min_coverage:
            continue
        missing_stores = [s["store_id"] for s in stores_sorted
                          if medicine_id not in stock[s["store_id"]]]
        rng.shuffle(missing_stores)
        for store_id in missing_stores[:min_coverage - coverage[medicine_id]]:
            stock[store_id].add(medicine_id)
            coverage[medicine_id] += 1
    return stock


def build_rows(stores_sorted, selected_medicines, stock, rng):
    mrp_by_id = {m["medicine_id"]: parse_float(m["mrp"]) for m in selected_medicines}
    # One seeded price factor per store.
    store_factor = {s["store_id"]: rng.uniform(0.92, 1.05) for s in stores_sorted}
    distance_by_store = {
        s["store_id"]: round(haversine_km(
            CENTER_LAT, CENTER_LNG, parse_float(s["lat"]), parse_float(s["lng"])), 4)
        for s in stores_sorted
    }

    pairs = sorted((store_id, medicine_id)
                   for store_id, meds in stock.items() for medicine_id in meds)
    rows = []
    for store_id, medicine_id in pairs:
        mrp = mrp_by_id[medicine_id]
        price = round(min(mrp, mrp * rng.uniform(0.55, 0.98)
                          * store_factor[store_id]), 2)
        price = max(1.0, min(price, mrp))
        qty = rng.choices(QTY_CHOICES, weights=QTY_WEIGHTS, k=1)[0]
        rows.append({
            "source": "demo",
            "store_id": store_id,
            "medicine_id": medicine_id,
            "price": f"{price:.2f}",
            "mrp": f"{mrp:.2f}",
            "qty": qty,
            "availability": availability_for(qty),
            "distance_km": f"{distance_by_store[store_id]:.4f}",
        })
    rows.sort(key=lambda r: (r["store_id"], r["medicine_id"]))
    return rows


def validate(rows, all_store_ids, selected_ids, mrp_by_id, coords_by_store,
             n_stores, n_medicines):
    pairs = [(r["store_id"], r["medicine_id"]) for r in rows]
    assert len(pairs) == len(set(pairs)), "duplicate (store_id, medicine_id) pair"
    assert pairs == sorted(pairs), "rows are not sorted by store_id, medicine_id"

    per_store = Counter(r["store_id"] for r in rows)
    per_medicine = Counter(r["medicine_id"] for r in rows)
    assert set(per_store) == set(coords_by_store), "store set mismatch"
    assert all(c >= MIN_PER_STORE for c in per_store.values()), "store below min density"
    min_coverage = math.ceil(0.60 * n_stores)
    assert set(per_medicine) == set(selected_ids), "medicine set mismatch"
    assert all(c >= min_coverage for c in per_medicine.values()), \
        "medicine below 60% store coverage"
    assert n_stores == len(per_store) and n_medicines == len(per_medicine)

    for row in rows:
        assert row["source"] == "demo"
        assert row["store_id"] in all_store_ids, "store_id not in stores_osm.csv"
        assert row["medicine_id"] in selected_ids, "medicine_id not in selection"
        price, mrp, qty = float(row["price"]), float(row["mrp"]), int(row["qty"])
        assert abs(mrp - mrp_by_id[row["medicine_id"]]) < 1e-9, "mrp mismatch"
        assert 1.0 <= price <= mrp, "price out of bounds"
        assert qty >= 0 and qty in QTY_CHOICES, "qty not an allowed weighted choice"
        assert row["availability"] == availability_for(qty), "availability/qty mismatch"
        lat, lng = coords_by_store[row["store_id"]]
        recomputed = haversine_km(CENTER_LAT, CENTER_LNG, lat, lng)
        assert abs(float(row["distance_km"]) - recomputed) <= 0.01, \
            "distance_km does not recompute within 0.01 km"
    return per_store, per_medicine


def main():
    out_dir = default_out_dir()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stores", default=out_dir / "stores_osm.csv")
    parser.add_argument("--medicines", default=out_dir / "medicine_normalized.csv")
    parser.add_argument("--output", default=out_dir / "offers_dense.csv")
    args = parser.parse_args()

    store_rows = read_csv(args.stores)
    medicine_rows = read_csv(args.medicines)
    all_store_ids = {(r.get("store_id") or "").strip() for r in store_rows} - {""}

    stores = pick_stores(store_rows)
    if not stores:
        raise SystemExit("No usable pharmacy stores found in stores_osm.csv")
    stores_sorted = sorted(stores, key=lambda r: r["store_id"].strip())

    selected, n_eligible = pick_medicines(medicine_rows)
    if not selected:
        raise SystemExit("No eligible medicines found in medicine_normalized.csv")
    medicine_ids = [m["medicine_id"] for m in selected]

    rng = random.Random(SEED)
    stock = build_stock(stores_sorted, medicine_ids, rng)
    rows = build_rows(stores_sorted, selected, stock, rng)

    coords_by_store = {s["store_id"]: (parse_float(s["lat"]), parse_float(s["lng"]))
                       for s in stores_sorted}
    mrp_by_id = {m["medicine_id"]: parse_float(m["mrp"]) for m in selected}
    selected_ids = set(medicine_ids)
    per_store, per_medicine = validate(
        rows, all_store_ids, selected_ids, mrp_by_id, coords_by_store,
        n_stores=len(stores_sorted), n_medicines=len(selected))

    output_path = Path(args.output)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(rows)

    # Re-read the written file and re-validate what is actually on disk.
    with output_path.open(newline="", encoding="utf-8") as handle:
        reader = csv.DictReader(handle)
        assert reader.fieldnames == FIELDS, f"bad header: {reader.fieldnames}"
        disk_rows = list(reader)
    assert len(disk_rows) == len(rows), "row count changed on disk"
    validate(disk_rows, all_store_ids, selected_ids, mrp_by_id, coords_by_store,
             n_stores=len(stores_sorted), n_medicines=len(selected))

    n_rows = len(rows)
    n_oos = sum(1 for r in rows if r["availability"] == "out_of_stock")
    discounts = [100.0 * (float(r["mrp"]) - float(r["price"])) / float(r["mrp"])
                 for r in rows]
    print(f"stores_used: {len(per_store)}")
    print(f"medicines_used: {len(per_medicine)} (eligible pool: {n_eligible})")
    print(f"rows: {n_rows}")
    print(f"out_of_stock_pct: {100.0 * n_oos / n_rows:.2f}% ({n_oos}/{n_rows})")
    print(f"discount_vs_mrp_pct: min={min(discounts):.2f}% max={max(discounts):.2f}%")
    print(f"per_store_rows: min={min(per_store.values())} max={max(per_store.values())}")
    print(f"per_medicine_stores: min={min(per_medicine.values())} "
          f"max={max(per_medicine.values())} (of {len(stores_sorted)} stores)")
    print(f"output: {output_path}")


if __name__ == "__main__":
    main()
