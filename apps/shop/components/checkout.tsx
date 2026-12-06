// Owner: Vinayak (P4 / keyboard-first checkout and persistent cart metadata)
"use client";
import { useRef, useState } from "react";
import { catalog, rpc } from "../lib/client";
import { addToCart, barcodeMatch, estimate } from "../lib/billing";
import type { Batch, CartItem, Invoice, Run, ShopMedicine } from "../lib/types";
import { data, Field, money } from "./common";

export function Checkout({
  storeId,
  batches,
  run,
  busy,
  onInvoice,
}: {
  storeId: string;
  batches: Batch[];
  run: Run;
  busy: boolean;
  onInvoice: (invoice: Invoice) => void;
}) {
  const [cart, setCart] = useState<CartItem[]>([]);
  const [results, setResults] = useState<ShopMedicine[]>([]);
  const [query, setQuery] = useState("");
  const [lookupMessage, setLookupMessage] = useState("");
  const [discount, setDiscount] = useState(0);
  const [pending, setPending] = useState<{
    request_id: string;
    items: { medicine_id: string; qty: number }[];
    payment_mode: string;
    customer: null;
    discount: number;
    rx_details: { verified_by: string; reference: string } | null;
  } | null>(null);
  const scanner = useRef<HTMLInputElement>(null);
  const preview = estimate(cart, batches);
  const rx = cart.some((i) => i.medicine.rx_required);
  async function submitSale(payload: NonNullable<typeof pending>) {
    const result = await rpc<Invoice>("create_shop_invoice", {
      store_id: storeId,
      ...payload,
    });
    setPending(null);
    setCart([]);
    setDiscount(0);
    onInvoice(result);
    scanner.current?.focus();
  }
  return (
    <section>
      <h2>Quick sell / बिक्री</h2>
      <p>
        Scan then Enter; ambiguous matches must be selected. Prices are per
        pack. / स्कैन करके Enter दबाएँ; सही दवा चुनें। कीमत प्रति पैक है।
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const submitted = query.trim();
          if (!submitted) return;
          void run(async () => {
            // Await this exact scan, never a previous debounced search.
            const found = await catalog(submitted);
            const match = barcodeMatch(found, submitted);
            setResults(found);
            setLookupMessage(
              !found.length
                ? "No matching medicine / दवा नहीं मिली"
                : !match
                  ? "Select the correct medicine below / नीचे सही दवा चुनें"
                  : "",
            );
            if (match) {
              setCart((old) => addToCart(old, match, 1));
              setQuery("");
              setResults([]);
            }
            scanner.current?.focus();
          });
        }}
      >
        <label>
          Barcode / medicine / बारकोड या दवा
          <input
            ref={scanner}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            disabled={busy || !!pending}
          />
        </label>
        <button disabled={busy || !!pending || !query.trim()}>
          Find / खोजें
        </button>
      </form>
      {lookupMessage && <p role="status">{lookupMessage}</p>}
      {results.length > 0 && (
        <ul>
          {results.map((m) => (
            <li key={m.medicine_id}>
              <button
                disabled={busy || !!pending}
                onClick={() => {
                  setCart((old) => addToCart(old, m, 1));
                  setResults([]);
                  setQuery("");
                  setLookupMessage("");
                  scanner.current?.focus();
                }}
              >
                {m.brand} · {m.strength} · {m.pack_size}
                {m.rx_required ? " · Rx" : ""} — Add / जोड़ें
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="table">
        <table>
          <thead>
            <tr>
              <th>Medicine / दवा</th>
              <th>Packs / पैक</th>
              <th>Action / कार्य</th>
            </tr>
          </thead>
          <tbody>
            {cart.map((item) => (
              <tr key={item.medicine.medicine_id}>
                <td>
                  {item.medicine.brand} · {item.medicine.pack_size}
                  {item.medicine.rx_required && " · Rx"}
                </td>
                <td>
                  <input
                    aria-label={`${item.medicine.brand} packs`}
                    type="number"
                    min={1}
                    step={1}
                    value={item.qty}
                    disabled={busy || !!pending}
                    onChange={(e) => {
                      const qty = Number(e.target.value);
                      if (Number.isSafeInteger(qty) && qty > 0)
                        setCart(
                          cart.map((i) => (i === item ? { ...i, qty } : i)),
                        );
                    }}
                  />
                </td>
                <td>
                  <button
                    disabled={busy || !!pending}
                    onClick={() => setCart(cart.filter((i) => i !== item))}
                  >
                    Remove / हटाएँ
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!cart.length && <p>Cart empty / कार्ट खाली है</p>}
      <p>
        Estimated subtotal / अनुमानित राशि: {money(preview.subtotal)} · After
        discount / छूट के बाद: {money(Math.max(0, preview.subtotal - discount))}
      </p>
      <p>
        Final prices and stock are checked by the database at sale time. / बिक्री
        के समय अंतिम कीमत और स्टॉक जाँचे जाते हैं।
      </p>
      {!!preview.missing.length && (
        <p role="alert">
          Insufficient unexpired stock / उपलब्ध स्टॉक कम:{" "}
          {preview.missing.join(", ")}
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const values = data(e.currentTarget);
          const payload = pending || {
            request_id: crypto.randomUUID(),
            items: cart.map((i) => ({
              medicine_id: i.medicine.medicine_id,
              qty: i.qty,
            })),
            payment_mode: values.payment_mode,
            customer: null,
            discount,
            rx_details: rx
              ? {
                  verified_by: values.verified_by.trim(),
                  reference: values.reference.trim(),
                }
              : null,
          };
          setPending(payload);
          void run(() => submitSale(payload));
        }}
      >
        <fieldset disabled={busy || !!pending}>
          <legend>Payment / भुगतान</legend>
          <label>
            Mode / तरीका
            <select name="payment_mode">
              <option value="cash">Cash / नकद</option>
              <option value="upi">UPI</option>
              <option value="card">Card / कार्ड</option>
            </select>
          </label>
          <Field
            label="Discount ₹ / छूट"
            name="discount"
            type="number"
            min={0}
            max={preview.subtotal}
            step="0.01"
            value={discount}
            onChange={(e) => setDiscount(Number(e.target.value))}
          />
          {rx && (
            <aside>
              <strong>
                Inspect the original prescription / मूल पर्चे की जाँच करें
              </strong>
              <Field
                label="Verifying pharmacist / जाँचकर्ता फार्मासिस्ट"
                name="verified_by"
                pattern=".*\S.*"
              />
              <Field
                label="Prescription record reference / पर्चे का संदर्भ"
                name="reference"
                pattern=".*\S.*"
              />
            </aside>
          )}
        </fieldset>
        {!pending && (
          <button disabled={busy || !cart.length || !!preview.missing.length}>
            Complete sale / बिक्री पूरी करें
          </button>
        )}
      </form>
      {pending && (
        <aside>
          <p>
            Sale outcome pending. Retry the same request safely; check invoice
            history before starting another sale. / परिणाम लंबित है। वही अनुरोध
            दोबारा भेजें; नई बिक्री से पहले बिल सूची देखें।
          </p>
          <button
            disabled={busy}
            onClick={() => void run(() => submitSale(pending))}
          >
            Retry same sale / फिर प्रयास करें
          </button>
          <button
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  "Have you checked invoice history for this sale? / क्या आपने बिल सूची जाँची है?",
                )
              )
                setPending(null);
            }}
          >
            Unlock after checking history / सूची जाँचकर बदलें
          </button>
        </aside>
      )}
    </section>
  );
}

export function Receipt({ invoice }: { invoice: Invoice }) {
  const receipt = invoice.receipt;
  return (
    <section id="invoice">
      <h2>{receipt?.store.name || "Invoice / बिल"}</h2>
      {receipt && (
        <>
          <p>
            {receipt.store.address}
            <br />
            {receipt.store.phone}
          </p>
          <p>
            Licence / लाइसेंस: {receipt.store.licence_no}
            <br />
            GSTIN: {receipt.store.gstin || "—"}
            <br />
            Pharmacist / फार्मासिस्ट: {receipt.store.pharmacist_name}
          </p>
        </>
      )}
      {!receipt && (
        <p>
          Legacy invoice: historical shop details unavailable. / पुराने बिल की
          दुकान जानकारी उपलब्ध नहीं है।
        </p>
      )}
      <h3>Invoice / बिल #{invoice.invoice_no}</h3>
      <p>
        {new Date(invoice.created_at).toLocaleString("en-IN", {
          timeZone: "Asia/Kolkata",
        })}{" "}
        IST
      </p>
      {receipt
        ? receipt.items.map((i, n) => (
            <p key={n}>
              {i.brand} · {i.pack_size}
              <br />
              {i.batch_no} · {i.expiry_date}
              <br />
              {i.qty} × {money(i.rate)} = {money(i.line_total)}
            </p>
          ))
        : invoice.items.map((i, n) => (
            <p key={n}>
              {i.medicine_id}: {i.qty} × {money(i.rate)} = {money(i.line_total)}
            </p>
          ))}
      <p>
        Subtotal / उप-योग {money(invoice.subtotal)}
        <br />
        Discount / छूट {money(invoice.discount)}
        <br />
        <strong>Total / कुल {money(invoice.total)}</strong>
        <br />
        {invoice.payment_mode}
      </p>
      <p>
        Billing-lite; GST calculation not configured. / GST गणना कॉन्फ़िगर नहीं है।
      </p>
      <button onClick={() => window.print()}>Print 80mm / प्रिंट करें</button>
    </section>
  );
}
