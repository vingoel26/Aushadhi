// Owner: Vinayak (P4 / cart identity and deterministic FEFO estimates)
import type { Batch, CartItem, ShopMedicine } from "./types";
export function addToCart(
  cart: CartItem[],
  medicine: ShopMedicine,
  qty: number,
): CartItem[] {
  if (!Number.isSafeInteger(qty) || qty <= 0)
    throw new Error("Use positive whole packs / पूरे पैक दर्ज करें");
  const existing = cart.find(
    (item) => item.medicine.medicine_id === medicine.medicine_id,
  );
  if (existing)
    return cart.map((item) =>
      item === existing ? { ...item, qty: item.qty + qty } : item,
    );
  return [...cart, { medicine, qty }];
}
export function barcodeMatch(results: ShopMedicine[], query: string) {
  const exact = results.filter(
    (m) => m.barcode === query || m.brand.toLowerCase() === query.toLowerCase(),
  );
  return exact.length === 1 ? exact[0] : null;
}
export function indiaDate(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}
export function estimate(
  cart: CartItem[],
  batches: Batch[],
  today = indiaDate(),
) {
  let paise = 0;
  const missing: string[] = [];
  for (const item of cart) {
    let needed = item.qty;
    const eligible = batches
      .filter(
        (b) =>
          b.medicine_id === item.medicine.medicine_id &&
          b.expiry_date >= today &&
          b.qty > 0,
      )
      .sort(
        (a, b) =>
          a.expiry_date.localeCompare(b.expiry_date) ||
          a.id.localeCompare(b.id),
      );
    for (const batch of eligible) {
      const take = Math.min(needed, batch.qty);
      paise += Math.round(Number(batch.effective_price) * 100) * take;
      needed -= take;
      if (!needed) break;
    }
    if (needed) missing.push(`${item.medicine.brand}: ${needed}`);
  }
  return { subtotal: paise / 100, missing };
}
