// Owner: Vinayak (P4 / cart and FEFO regression coverage)
import test from "node:test";
import assert from "node:assert/strict";
import { addToCart, barcodeMatch, estimate, indiaDate } from "../lib/billing";
import type { Batch, ShopMedicine } from "../lib/types";
const medicine = {
  medicine_id: "rx",
  brand: "Rx brand",
  rx_required: true,
  barcode: "123",
} as ShopMedicine;
test("cart retains identity and Rx metadata and merges repeat scans", () => {
  const cart = addToCart(addToCart([], medicine, 1), medicine, 2);
  assert.equal(cart.length, 1);
  assert.equal(cart[0].qty, 3);
  assert.equal(cart[0].medicine.rx_required, true);
  assert.throws(() => addToCart(cart, medicine, 1.5));
});
test("a single fuzzy result is never an exact barcode/name match", () => {
  assert.equal(barcodeMatch([medicine], "12"), null);
  assert.equal(barcodeMatch([medicine], "123"), medicine);
  assert.equal(barcodeMatch([medicine], "rx brand"), medicine);
  assert.equal(
    barcodeMatch([medicine, { ...medicine, medicine_id: "other" }], "123"),
    null,
  );
});
test("FEFO estimate excludes expired stock, consumes early batches first and reports shortages", () => {
  const batches = [
    {
      id: "expired",
      medicine_id: "rx",
      qty: 99,
      expiry_date: "2026-01-01",
      effective_price: 1,
    },
    {
      id: "late",
      medicine_id: "rx",
      qty: 5,
      expiry_date: "2027-01-01",
      effective_price: 20.25,
    },
    {
      id: "early",
      medicine_id: "rx",
      qty: 2,
      expiry_date: "2026-12-15",
      effective_price: 10.1,
    },
  ] as Batch[];
  assert.deepEqual(
    estimate(addToCart([], medicine, 3), batches, "2026-12-06"),
    { subtotal: 40.45, missing: [] },
  );
  assert.deepEqual(
    estimate(addToCart([], medicine, 8), batches, "2026-12-06"),
    { subtotal: 121.45, missing: ["Rx brand: 1"] },
  );
});
test("daily reporting uses India calendar boundaries", () => {
  assert.equal(indiaDate(new Date("2026-12-06T19:00:00Z")), "2026-12-07");
});
