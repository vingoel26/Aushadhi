// Owner: Vinayak (P4 / batch inventory, purchases and expiry alerts)
"use client";
import { useState } from "react";
import { catalog, rpc } from "../lib/client";
import { indiaDate } from "../lib/billing";
import type { Batch, Run, ShopMedicine } from "../lib/types";
import { data, Field, money } from "./common";
export function MedicinePicker({
  onPick,
  run,
  busy,
}: {
  onPick: (m: ShopMedicine) => void;
  run: Run;
  busy: boolean;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ShopMedicine[]>([]);
  return (
    <div>
      <label>
        Find medicine / दवा खोजें
        <input value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          void run(async () => setResults(await catalog(query.trim())))
        }
      >
        Search catalog / सूची खोजें
      </button>
      {results.map((m) => (
        <button
          type="button"
          key={m.medicine_id}
          disabled={busy}
          onClick={() => {
            onPick(m);
            setResults([]);
          }}
        >
          {m.brand} · {m.strength} · {m.pack_size}
          {m.rx_required ? " · Rx" : ""}
        </button>
      ))}
      {!results.length && (
        <small>
          Search by brand, salt or barcode. / नाम, साल्ट या बारकोड से खोजें।
        </small>
      )}
    </div>
  );
}
export function Inventory({
  storeId,
  batches,
  run,
  busy,
  refresh,
}: {
  storeId: string;
  batches: Batch[];
  run: Run;
  busy: boolean;
  refresh: () => Promise<void>;
}) {
  const [medicine, setMedicine] = useState<ShopMedicine | null>(null);
  const [filter, setFilter] = useState("");
  const today = indiaDate();
  const soon = indiaDate(new Date(Date.now() + 30 * 86400000));
  const totals = new Map<string, number>();
  for (const b of batches)
    if (b.expiry_date >= today)
      totals.set(b.medicine_id, (totals.get(b.medicine_id) || 0) + b.qty);
  return (
    <section>
      <h2>Inventory / स्टॉक</h2>
      <label>
        Filter / फ़िल्टर
        <input value={filter} onChange={(e) => setFilter(e.target.value)} />
      </label>
      <p>
        Quantities are catalog packs; expired packs are not sellable. / मात्रा पैक
        में है; एक्सपायर पैक नहीं बिक सकते।
      </p>
      <div className="table">
        <table>
          <thead>
            <tr>
              <th>Medicine / दवा</th>
              <th>Batch / बैच</th>
              <th>Packs / पैक</th>
              <th>Price / कीमत</th>
              <th>Expiry / समाप्ति</th>
            </tr>
          </thead>
          <tbody>
            {batches
              .filter((b) =>
                `${b.brand} ${b.batch_no}`
                  .toLowerCase()
                  .includes(filter.toLowerCase()),
              )
              .map((b) => (
                <tr key={b.id}>
                  <td>
                    {b.brand} · {b.pack_size}
                    {(totals.get(b.medicine_id) || 0) <= 5 && " · LOW / कम"}
                  </td>
                  <td>{b.batch_no}</td>
                  <td>{b.qty}</td>
                  <td>{money(b.effective_price)}</td>
                  <td>
                    {b.expiry_date}
                    {b.qty > 0 && b.expiry_date < today
                      ? " · EXPIRED / समाप्त"
                      : b.qty > 0 && b.expiry_date <= soon
                        ? " · SOON / जल्द"
                        : ""}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {!batches.length && <p>No purchases yet / अभी कोई खरीद नहीं</p>}
      <h3>Add purchase / खरीद जोड़ें</h3>
      <MedicinePicker onPick={setMedicine} run={run} busy={busy} />
      {medicine && (
        <form
          key={medicine.medicine_id}
          onSubmit={(e) => {
            e.preventDefault();
            const values = data(e.currentTarget);
            const form = e.currentTarget;
            void run(async () => {
              await rpc("add_stock", {
                store_id: storeId,
                medicine_id: medicine.medicine_id,
                ...values,
                qty: Number(values.qty),
                purchase_price: Number(values.purchase_price),
                selling_price: Number(values.selling_price),
                mrp: Number(values.mrp),
              });
              form.reset();
              await refresh();
            });
          }}
        >
          <h4>
            {medicine.brand} · {medicine.pack_size}
          </h4>
          <Field label="Batch / बैच" name="batch_no" pattern=".*\S.*" />
          <Field
            label="Expiry / समाप्ति"
            name="expiry"
            type="date"
            min={today}
          />
          <Field
            label="Packs / पैक"
            name="qty"
            type="number"
            min={1}
            max={1000000}
            step={1}
          />
          <Field
            label="Purchase ₹ / खरीद कीमत"
            name="purchase_price"
            type="number"
            min={0}
            step="0.01"
          />
          <Field
            label="Selling ₹ / बिक्री कीमत"
            name="selling_price"
            type="number"
            min={0}
            step="0.01"
          />
          <Field
            label="MRP ₹"
            name="mrp"
            type="number"
            min={0}
            step="0.01"
            defaultValue={medicine.mrp}
          />
          <button disabled={busy}>Record purchase / खरीद सहेजें</button>
        </form>
      )}
      <h3>Adjustment / समायोजन</h3>
      <p>
        Signed pack change; history is never overwritten. / पैक की कमी के लिए
        ऋणात्मक संख्या दर्ज करें। इतिहास नहीं बदलता।
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const values = data(e.currentTarget);
          void run(async () => {
            await rpc("adjust_stock", {
              store_id: storeId,
              batch_id: values.batch_id,
              qty: Number(values.qty),
            });
            await refresh();
          });
        }}
      >
        <label>
          Batch / बैच
          <select name="batch_id" required>
            {batches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.brand} · {b.batch_no} · {b.qty}
              </option>
            ))}
          </select>
        </label>
        <Field
          label="Signed quantity / मात्रा में बदलाव"
          name="qty"
          type="number"
          step={1}
        />
        <button disabled={busy || !batches.length}>
          Record adjustment / समायोजन सहेजें
        </button>
      </form>
    </section>
  );
}
