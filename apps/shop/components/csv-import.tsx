// Owner: Vinayak (P4 / reviewed atomic CSV workflow)
"use client";
import { useState } from "react";
import { catalog, rpc } from "../lib/client";
import { exportCSV, parseStockCSV } from "../lib/csv";
import type { Batch, Run } from "../lib/types";
export function download(name: string, text: string) {
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const headers =
  "medicine_id,batch_no,expiry,qty,purchase_price,selling_price,mrp";
export function CsvImport({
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
  const [preview, setPreview] = useState<ReturnType<
    typeof parseStockCSV
  > | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  return (
    <section>
      <h2>CSV import / CSV आयात</h2>
      <p>
        Purchases add to stock. Import each purchase only once. Review before
        confirming. / खरीद से स्टॉक बढ़ता है। एक खरीद केवल एक बार आयात करें।
      </p>
      <button onClick={() => download("purchase-template.csv", headers + "\n")}>
        Download template / नमूना डाउनलोड
      </button>
      <button
        onClick={() =>
          download(
            "inventory-report.csv",
            exportCSV(
              batches.map((b) => ({
                medicine_id: b.medicine_id,
                brand: b.brand,
                batch_no: b.batch_no,
                expiry: b.expiry_date,
                packs_remaining: b.qty,
                purchase_price: b.purchase_price,
                selling_price: b.selling_price,
                mrp: b.mrp,
              })),
            ),
          )
        }
      >
        Export inventory report / स्टॉक रिपोर्ट
      </button>
      <p>
        Inventory reports are not purchase-import files. / स्टॉक रिपोर्ट को खरीद
        की तरह आयात न करें।
      </p>
      <input
        type="file"
        accept=".csv,text/csv"
        aria-label="Stock CSV"
        disabled={busy}
        onChange={(e) => {
          const file = e.target.files?.[0];
          setPreview(null);
          if (!file) return;
          void run(async () => {
            if (file.size > 2 * 1024 * 1024)
              throw new Error("CSV maximum 2 MB / अधिकतम 2 MB");
            const parsed = parseStockCSV(await file.text());
            if (parsed.rows.length && parsed.rows.length <= 1000) {
              const medicines = await catalog("", [
                ...new Set(parsed.rows.map((r) => r.medicine_id)),
              ]);
              const lookup = Object.fromEntries(
                medicines.map((m) => [m.medicine_id, m.brand]),
              );
              setNames(lookup);
              for (const row of parsed.rows)
                if (!lookup[row.medicine_id])
                  parsed.errors.push(
                    `Unknown medicine / अज्ञात दवा: ${row.medicine_id}`,
                  );
            }
            setPreview(parsed);
          });
        }}
      />
      {preview && (
        <>
          <p>
            {preview.rows.length} valid rows / मान्य पंक्तियाँ ·{" "}
            {preview.errors.length} errors / त्रुटियाँ. Nothing written / अभी सहेजा
            नहीं गया।
          </p>
          {preview.errors.map((error, i) => (
            <p className="error" key={i}>
              {error}
            </p>
          ))}
          <div className="table">
            <table>
              <thead>
                <tr>
                  <th>Medicine / दवा</th>
                  <th>Batch / बैच</th>
                  <th>Expiry / समाप्ति</th>
                  <th>Packs / पैक</th>
                  <th>Purchase / खरीद</th>
                  <th>Sale / बिक्री</th>
                  <th>MRP</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r, i) => (
                  <tr key={i}>
                    <td>{names[r.medicine_id] || r.medicine_id}</td>
                    <td>{r.batch_no}</td>
                    <td>{r.expiry}</td>
                    <td>{r.qty}</td>
                    <td>{r.purchase_price}</td>
                    <td>{r.selling_price}</td>
                    <td>{r.mrp}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button
            disabled={busy || !!preview.errors.length || !preview.rows.length}
            onClick={() =>
              void run(async () => {
                await rpc("add_stock_bulk", {
                  rows: preview.rows.map((r) => ({ ...r, store_id: storeId })),
                });
                setPreview(null);
                await refresh();
              })
            }
          >
            Confirm purchase import / खरीद आयात की पुष्टि
          </button>
        </>
      )}
    </section>
  );
}
