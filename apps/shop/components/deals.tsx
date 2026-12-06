// Owner: Vinayak (P4 / price and deal management)
"use client";
import { useState } from "react";
import { rpc } from "../lib/client";
import type { Batch, Deal, Run, ShopMedicine } from "../lib/types";
import { data, Field } from "./common";
import { MedicinePicker } from "./inventory";
function localTime(value: string) {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
export function Deals({
  storeId,
  batches,
  deals,
  names,
  run,
  busy,
  refresh,
}: {
  storeId: string;
  batches: Batch[];
  deals: Deal[];
  names: Record<string, ShopMedicine>;
  run: Run;
  busy: boolean;
  refresh: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<Deal | null>(null);
  const [medicine, setMedicine] = useState<ShopMedicine | null>(null);
  const [scope, setScope] = useState("medicine");
  return (
    <section>
      <h2>Prices & deals / कीमत और ऑफ़र</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const values = data(e.currentTarget);
          void run(async () => {
            await rpc("set_price", {
              store_id: storeId,
              batch_id: values.batch_id,
              price: Number(values.price),
            });
            await refresh();
          });
        }}
      >
        <label>
          Batch / बैच
          <select name="batch_id">
            {batches.map((b) => (
              <option value={b.id} key={b.id}>
                {b.brand} · {b.batch_no} · ₹{b.selling_price}
              </option>
            ))}
          </select>
        </label>
        <Field
          label="New price ₹ / नई कीमत"
          name="price"
          type="number"
          min={0}
          step="0.01"
        />
        <button disabled={busy || !batches.length}>Set price / कीमत सहेजें</button>
      </form>
      <h3>Deals / ऑफ़र</h3>
      <p>
        Highest active percentage discount applies; discounts do not stack. /
        सबसे बड़ी सक्रिय छूट लागू होती है; छूट जोड़ी नहीं जाती।
      </p>
      {deals.map((d) => (
        <article key={d.id}>
          {d.medicine_id
            ? names[d.medicine_id]?.brand || d.medicine_id
            : d.category}{" "}
          · {d.discount_pct}% · {new Date(d.valid_from).toLocaleString()} →{" "}
          {new Date(d.valid_to).toLocaleString()}
          <button
            disabled={busy}
            onClick={() => {
              setEditing(d);
              setScope(d.medicine_id ? "medicine" : "category");
              setMedicine(d.medicine_id ? names[d.medicine_id] || null : null);
            }}
          >
            Edit / बदलें
          </button>
        </article>
      ))}
      <h3>{editing ? "Edit deal / ऑफ़र बदलें" : "New deal / नया ऑफ़र"}</h3>
      <label>
        Applies to / किस पर
        <select value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="medicine">Medicine / दवा</option>
          <option value="category">Category / श्रेणी</option>
        </select>
      </label>
      {scope === "medicine" && (
        <>
          <MedicinePicker run={run} busy={busy} onPick={setMedicine} />
          <p>{medicine?.brand}</p>
        </>
      )}
      <form
        key={editing?.id || "new"}
        onSubmit={(e) => {
          e.preventDefault();
          const values = data(e.currentTarget);
          void run(async () => {
            const args = {
              store_id: storeId,
              medicine_id: scope === "medicine" ? medicine?.medicine_id : null,
              category: scope === "category" ? values.category.trim() : null,
              discount_pct: Number(values.discount_pct),
              valid_from: new Date(values.valid_from).toISOString(),
              valid_to: new Date(values.valid_to).toISOString(),
            };
            await rpc(
              editing ? "update_shop_deal" : "create_deal",
              editing ? { ...args, deal_id: editing.id } : args,
            );
            setEditing(null);
            setMedicine(null);
            await refresh();
          });
        }}
      >
        {scope === "category" && (
          <Field
            label="Catalog category / कैटलॉग श्रेणी"
            name="category"
            defaultValue={editing?.category || ""}
          />
        )}
        <Field
          label="Discount % / छूट %"
          name="discount_pct"
          type="number"
          min={0}
          max={100}
          step="0.01"
          defaultValue={editing?.discount_pct}
        />
        <Field
          label="Starts (local time) / शुरुआत"
          name="valid_from"
          type="datetime-local"
          defaultValue={editing ? localTime(editing.valid_from) : undefined}
        />
        <Field
          label="Ends (local time) / अंत"
          name="valid_to"
          type="datetime-local"
          defaultValue={editing ? localTime(editing.valid_to) : undefined}
        />
        <button disabled={busy || (scope === "medicine" && !medicine)}>
          Save deal / सहेजें
        </button>
        {editing && (
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setMedicine(null);
            }}
          >
            Cancel edit / रद्द करें
          </button>
        )}
      </form>
    </section>
  );
}
