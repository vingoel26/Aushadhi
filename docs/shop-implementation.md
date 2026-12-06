<!-- Owner: Vinayak (P4 / implementation status, contract handoff and pilot checklist) -->

# Shop implementation and acceptance

## Scope delivered

| PRD    | Implementation                                                                                                                                           |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P4-1   | Auth, editable profile, coordinate/GPS/clickable map pin, pharmacist/private licence, seven-day IST hours                                                |
| P4-2–3 | Existing append-only ledger/FEFO retained; guarded shop RPCs, receipt snapshots, idempotent sale retries, owner/concurrency/rollback tests               |
| P4-4   | Catalog lookup independent of customer search, named batches, pack counts, low/expired/30-day alerts, purchases and signed adjustments                   |
| P4-5   | Exact awaited barcode/name lookup, explicit ambiguous selection, merged/editable cart, FEFO estimate, payment/discount, invoice history and 80mm reprint |
| P4-6   | CSV template, strict dates/prices/headers, catalog validation, row preview, atomic import, formula-safe inventory export                                 |
| P4-7   | Batch price changes, medicine/category percentage deals, list/edit and public invalidation                                                               |
| P4-8   | Persistent Rx metadata, mandatory pharmacist/reference, server rejection of blank verification, saved receipt identity                                   |
| P4-9   | Flagged pending/cancel/confirm pickup, payment and Rx form, existing API expiry worker, lifecycle concurrency tests                                      |
| P4-10  | Flagged date-range sales/expiry reports, complete range totals, paged invoice list and explicitly labelled loaded-row export                             |
| P4-11  | Bilingual controls and task help; human language review and real-shop pilot pending                                                                      |

Quantities are **catalog packs**, not tablets. Checkout estimates use current batch
data and FEFO; the transaction recalculates prices/stock. A failed transport
response retains the sale request ID for a safe retry. Do not start another sale
until an uncertain result has been resolved by retry or invoice history.

CSV import records purchases, not stock replacement. Inventory exports are
reports, not round-trip purchase imports.

## Additive contract handoff (Anjali / P1)

Migration: `db/migrations/ledger/20261206000100_shop_completion.sql`.
Review these interfaces with the contract keeper before merging:

- `shop_catalog(q, ids)` → catalog JSON array including `medicine_id` and barcode;
  authenticated, up to 100 search results / 1,000 explicit IDs.
- `shop_inventory(store_id)` → owner-only batch JSON with quantities, effective
  prices, medicine name, pack size and Rx flag.
- `save_shop_profile(store_id|null, name, address, pincode, phone, lat, lng,
pharmacist_name, licence_no, gstin, hours)` → store UUID.
- `hours.weekly`: Monday through Sunday, seven `{closed,from,to}` objects;
  times are `HH:mm`, same-day IST intervals. `nearby_stores` retains its signature
  and uses this schedule for `is_open`; legacy `{open:boolean}` still works.
- `create_shop_invoice(store_id, request_id, items, payment_mode, customer,
discount, rx_details)` → existing invoice fields plus `receipt`.
  Same request/payload returns the original invoice; a changed payload is rejected.
- `shop_invoice(store_id, invoice_id)` → owned invoice with line items and snapshot.
- `update_shop_deal(store_id, deal_id, medicine_id, category, discount_pct,
valid_from, valid_to)` → void.
- `shop_sales_summary(store_id, date_from, date_to)` → `{count,total}` over the
  full inclusive India date range, independent of UI pagination.
- `invoices.receipt` is nullable for historical invoices; new invoices snapshot
  shop/licence/pharmacist and batch/medicine receipt details.
- `shop_sale_requests` is RPC-only and not directly exposed to authenticated users.
- The frozen `create_invoice` signature remains available, with stronger Rx
  validation and receipt snapshots. Its internal implementation is not executable
  by browser roles.

Shop transport/result types are in `apps/shop/lib/types.ts`. Regenerate shared
Supabase types against a migrated database using the existing
`CONTRACT_DATABASE_URL` workflow; do not treat hand-written types as generated
database evidence. Shared contract-owner acknowledgement is still required.

## Verification commands

```bash
npm test
npm run typecheck -w @sasta/shop
npm run build -w @sasta/shop
npm run test:shop
```

The default shop Playwright suite uses explicit network fixtures. It checks cart
Rx stability, checkout/print, CSV dry-run and profile submission; it does not
establish that a real database or Realtime is working.

For a **disposable local Supabase** with Docker available:

```bash
npm run db:start
npm run db:reset
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
  .venv/bin/pytest db/tests
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 \
NEXT_PUBLIC_SUPABASE_ANON_KEY='<local anon key>' \
SHOP_LIVE_TEST=1 npm run test:shop
```

Automated test execution in CI is currently disabled. Run the commands above
locally for unit, database and browser verification.

## Remaining release evidence

These are not marked complete by source code or fixture tests:

1. Run clean migrations, database tests and live browser journey successfully.
2. Regenerate shared database types and obtain P1 contract acknowledgement.
3. With Rohan/Anjali, measure a real shop sale through customer Realtime refetch:
   record sale commit and updated visible availability timestamps; target <5 s.
   Check price edits, deal edits and disconnection recovery too.
4. Print representative invoices on an 80mm printer. Record clipping, long names,
   multi-batch lines and reprint behavior.
5. Have a licensed pharmacist review receipt fields, prescription references,
   scheduled-drug records and applicable tax requirements. GST calculation
   remains explicitly unconfigured; this is billing-lite.
6. Run a real-shop Hindi/English, keyboard and USB-scanner walkthrough.

### Pilot feedback record template

- Date / shop (consented identifier) / tester:
- Version / environment:
- Tasks: profile, purchase, CSV, OTC sale, Rx block/verification, print, price/deal:
- Scanner / printer model:
- Sale-to-customer refresh measurements:
- Hindi labels/help issues:
- Blocking issue / reproduction / owner / resolution / retest:
- Pharmacist receipt review outcome:
- Pilot acceptance decision:

Do not record prescription images or patient details in this feedback document.
