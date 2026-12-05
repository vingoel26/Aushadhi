// Owner: Vinayak (P4 / invoice history, optional reports and pickup lifecycle)
"use client";
import { useState } from "react";
import { client, rpc } from "../lib/client";
import { indiaDate } from "../lib/billing";
import { exportCSV } from "../lib/csv";
import type {
  Batch,
  Invoice,
  Reservation,
  Run,
  ShopMedicine,
} from "../lib/types";
import { data, Field, money } from "./common";
import { download } from "./csv-import";
export function History({
  storeId,
  batches,
  reports,
  run,
  busy,
  onInvoice,
}: {
  storeId: string;
  batches: Batch[];
  reports: boolean;
  run: Run;
  busy: boolean;
  onInvoice: (invoice: Invoice) => void;
}) {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [from, setFrom] = useState(indiaDate());
  const [to, setTo] = useState(indiaDate());
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState(false);
  const [summary, setSummary] = useState<{
    count: number;
    total: number;
  } | null>(null);
  async function load(start: number) {
    if (from > to) throw new Error("Invalid date range / तारीख सीमा गलत है");
    const end = new Date(`${to}T00:00:00+05:30`);
    end.setUTCDate(end.getUTCDate() + 1);
    const { data, error } = await client()
      .from("invoices")
      .select(
        "id,invoice_no,subtotal,total,discount,gst_total,payment_mode,created_at",
      )
      .eq("store_id", storeId)
      .gte("created_at", `${from}T00:00:00+05:30`)
      .lt("created_at", end.toISOString())
      .order("created_at", { ascending: false })
      .order("id")
      .range(start, start + 99);
    if (error) throw error;
    const totals = await rpc<{ count: number; total: number }>(
      "shop_sales_summary",
      { store_id: storeId, date_from: from, date_to: to },
    );
    setSummary(totals);
    setInvoices((old) =>
      start ? [...old, ...(data as Invoice[])] : (data as Invoice[]),
    );
    setOffset(start + 100);
    setMore(data.length === 100);
  }
  return (
    <section>
      <h2>
        {reports
          ? "Sales & expiry reports / बिक्री और एक्सपायरी रिपोर्ट"
          : "Invoice history / बिल सूची"}
      </h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => load(0));
        }}
      >
        <Field
          disabled={busy}
          label="From (IST) / से"
          type="date"
          value={from}
          onChange={(e) => {
            setFrom(e.target.value);
            setInvoices([]);
            setMore(false);
            setSummary(null);
          }}
        />
        <Field
          disabled={busy}
          label="To (IST) / तक"
          type="date"
          value={to}
          onChange={(e) => {
            setTo(e.target.value);
            setInvoices([]);
            setMore(false);
            setSummary(null);
          }}
        />
        <button disabled={busy}>Load invoices / बिल देखें</button>
      </form>
      <p>
        Loaded invoices / लोड हुए बिल: {invoices.length} · Total loaded / लोड हुए
        बिलों का कुल:{" "}
        {money(invoices.reduce((sum, i) => sum + Number(i.total), 0))}
      </p>
      {summary && (
        <p>
          Full date range / पूरी तारीख सीमा: {summary.count} invoices / बिल ·{" "}
          {money(summary.total)}
        </p>
      )}
      {invoices.map((i) => (
        <p key={i.id}>
          #{i.invoice_no} ·{" "}
          {new Date(i.created_at).toLocaleString("en-IN", {
            timeZone: "Asia/Kolkata",
          })}{" "}
          IST · {money(i.total)} · {i.payment_mode}
          <button
            disabled={busy}
            onClick={() =>
              void run(async () =>
                onInvoice(
                  await rpc<Invoice>("shop_invoice", {
                    store_id: storeId,
                    invoice_id: i.id,
                  }),
                ),
              )
            }
          >
            View / reprint / बिल देखें
          </button>
        </p>
      ))}
      {more && (
        <button disabled={busy} onClick={() => void run(() => load(offset))}>
          Load more / और देखें
        </button>
      )}
      {reports && (
        <>
          <button
            disabled={!invoices.length}
            onClick={() => download("sales-loaded.csv", exportCSV(invoices))}
          >
            Export loaded sales / लोड हुई बिक्री डाउनलोड
          </button>
          <h3>Expiry within 30 days / अगले 30 दिन में समाप्त</h3>
          {batches
            .filter(
              (b) =>
                b.qty > 0 &&
                b.expiry_date <=
                  indiaDate(new Date(Date.now() + 30 * 86400000)),
            )
            .map((b) => (
              <p key={b.id}>
                {b.brand} · {b.batch_no} · {b.expiry_date} · {b.qty} packs / पैक
              </p>
            ))}
          <button
            onClick={() =>
              download(
                "expiry.csv",
                exportCSV(
                  batches.filter(
                    (b) =>
                      b.qty > 0 &&
                      b.expiry_date <=
                        indiaDate(new Date(Date.now() + 30 * 86400000)),
                  ),
                ),
              )
            }
          >
            Export expiry / एक्सपायरी डाउनलोड
          </button>
        </>
      )}
    </section>
  );
}
export function Pickups({
  reservations,
  names,
  run,
  busy,
  refresh,
  onInvoice,
}: {
  reservations: Reservation[];
  names: Record<string, ShopMedicine>;
  run: Run;
  busy: boolean;
  refresh: () => Promise<void>;
  onInvoice: (invoice: Invoice) => void;
}) {
  return (
    <section>
      <h2>Pickup holds / आरक्षण</h2>
      <p>
        Expired holds are released by the API worker. Refresh to see current
        status. / समाप्त आरक्षण API द्वारा हटते हैं। स्थिति ताज़ा करें।
      </p>
      {!reservations.length && <p>No reservations / कोई आरक्षण नहीं</p>}
      {reservations.map((r) => (
        <article key={r.id}>
          <h3>
            {names[r.medicine_id]?.brand || r.medicine_id} × {r.qty}
          </h3>
          <p>
            {r.contact} · {r.status} · {new Date(r.expires_at).toLocaleString()}
          </p>
          {r.status === "pending" && (
            <>
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await rpc("release_reservation", {
                      reservation_id: r.id,
                      expired: false,
                    });
                    await refresh();
                  })
                }
              >
                Cancel & release / रद्द करें
              </button>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const values = data(e.currentTarget);
                  void run(async () => {
                    const invoice = await rpc<Invoice>("confirm_reservation", {
                      reservation_id: r.id,
                      payment_mode: values.payment_mode,
                      rx_details: names[r.medicine_id]?.rx_required
                        ? {
                            verified_by: values.verified_by.trim(),
                            reference: values.reference.trim(),
                          }
                        : null,
                    });
                    onInvoice(invoice);
                  });
                }}
              >
                <label>
                  Payment / भुगतान
                  <select name="payment_mode">
                    <option value="cash">Cash / नकद</option>
                    <option value="upi">UPI</option>
                    <option value="card">Card / कार्ड</option>
                  </select>
                </label>
                {names[r.medicine_id]?.rx_required && (
                  <>
                    <p>Inspect original prescription / मूल पर्चा जाँचें</p>
                    <Field
                      label="Pharmacist / फार्मासिस्ट"
                      name="verified_by"
                      pattern=".*\S.*"
                    />
                    <Field
                      label="Prescription reference / पर्चे का संदर्भ"
                      name="reference"
                      pattern=".*\S.*"
                    />
                  </>
                )}
                <button
                  disabled={
                    busy ||
                    !names[r.medicine_id] ||
                    new Date(r.expires_at).getTime() <= Date.now()
                  }
                >
                  Confirm pickup & bill / पिकअप और बिल
                </button>
              </form>
            </>
          )}
        </article>
      ))}
    </section>
  );
}
