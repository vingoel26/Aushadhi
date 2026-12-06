<!-- Owner: Shared — Anjali (P1 / traceability maintainer); each module owner signs off -->

# PRD → implementation map

This maps the complete PRD scope to starter implementation locations. “Gate”
means a real-world release acceptance task, not missing starter code.

## Functional modules

| PRD tasks/features                                        | Files                                                                                          | Owner / acceptance notes                                     |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| P1-1, P1-2, P1-8 platform/migrations/seed                 | `supabase/config.toml`, `scripts/prepare_migrations.py`, `db/migrations/**`, `db/seed/dev.sql` | Anjali coordinates owner migrations                          |
| P1-3 catalog import/QA                                    | `db/seed/import_catalog.py`, catalog migration                                                 | Anjali; licensed ≥2,000-record import is a gate              |
| P1-4 reference ceilings/Jan Aushadhi                      | catalog migration and `generic_alternatives` RPC                                               | Anjali; reference dataset ingestion is a gate                |
| P1-5 OSM and pilot shops                                  | `db/seed/import_osm.py`, store schema; shop onboarding                                         | Anjali/Vinayak; 3–5 verified pilot shops are a gate          |
| P1-6 search/comparison/alternatives                       | `db/migrations/catalog/20260101000400_public_rpcs.sql`, `db/tests/test_database.py`            | Anjali; representative p95/EXPLAIN is a gate                 |
| P1-7, P2-12 live stock/freshness                          | ledger refresh/deal functions; `apps/customer/lib/client.ts`, customer `app/page.tsx`          | Vinayak writes, Anjali broadcast contract, Rohan UI          |
| P1-9 contracts/CI                                         | `packages/contracts/**`, `scripts/export_contracts.py`, `.github/workflows/ci.yml`             | Anjali keeper; Vaidik OpenAPI source                         |
| P1-10 trust signals                                       | store schema, shop onboarding, customer store cards                                            | Anjali schema, Vinayak entry, Rohan display                  |
| P1-11 hosting/backups/monitoring                          | `README.md`, API Dockerfile/logging, CI                                                        | Anjali platform; deployment/restore drills are gates         |
| P2-1 app/tokens/PWA/i18n                                  | customer layout/CSS/manifest/icon/button, `packages/ui-tokens/**`, `lib/features.ts`           | Rohan; full medical Hindi copy is a gate                     |
| P2-2 typed adapters/mocks                                 | customer `lib/client.ts`, `packages/contracts/src/**`, fixtures                                | Rohan; production fixture import excluded                    |
| P2-3 location                                             | customer `app/page.tsx`                                                                        | Rohan; GPS/manual-area fallback/local persistence            |
| P2-4, P2-5 home/search/category/filter                    | customer `app/page.tsx`, search/categories/deals RPCs                                          | Rohan; functional starter merchandising                      |
| P2-6 detail/generics/OTC                                  | customer selected-medicine panel, public RPCs, API info routes                                 | Rohan UI, Anjali data, Vaidik content                        |
| P2-7 basket/duplicates/Rx                                 | customer basket panel, API basket/check and tokens                                             | Rohan/Vaidik                                                 |
| P2-8 scan/review/receipt/strip                            | customer scan panel; API `ai.py`, `matching.py`, scan routes                                   | Rohan/Vaidik; receipts use the same medicine extraction path |
| P2-9 results/map/call/directions                          | customer results panel, `components/store-map.tsx`                                             | Rohan                                                        |
| P2-10 public store detail                                 | store cards and `store_detail` RPC                                                             | Rohan/Anjali                                                 |
| P2-11 optional share/offline/refill/savings/accessibility | customer `lib/features.ts`, feature-gated page sections                                        | Rohan; saved results/refill date are opt-in device storage   |
| P2-13 browser tests/deploy                                | customer tests, Playwright config, README deployment                                           | Rohan                                                        |
| P3-1 config/CORS/rate limits/Docker/health                | API `config.py`, `main.py`, Dockerfile                                                         | Vaidik                                                       |
| P3-2 DB read adapter                                      | API `repository.py`, role provisioning script                                                  | Vaidik; Anjali defines grants                                |
| P3-3 matching                                             | API `matching.py`, tests                                                                       | Vaidik; ~100-line labelled ≥85% evaluation is a gate         |
| P3-4, P3-5 OCR/strip/no persistence                       | API `ai.py`, `models.py`, scan routes                                                          | Vaidik; OpenAI credentials required                          |
| P3-6 basket/token                                         | API `tokens.py`, basket/check route                                                            | Vaidik; HMAC scope/expiry tests                              |
| P3-7 optimizer                                            | API `optimizer.py`, property tests                                                             | Vaidik; DB offers only                                       |
| P3-8 info/cache/review                                    | API info route, `repository.py`, intel migration                                               | Vaidik; popular batch scheduling is a deployment refinement  |
| P3-9 generic trust                                        | generic-explainer API route, customer panel                                                    | Vaidik/Rohan                                                 |
| P3-10 reservations/Rx                                     | reservations API, token verifier, pickup migration                                             | Vaidik API; Vinayak stock                                    |
| P3-11 guardrails/quota/manual fallback                    | `ai.py`, `matching.py`, API tests                                                              | Vaidik; no fake fallback predictions                         |
| P3-12 observability                                       | API request middleware/request ID/status/latency logs                                          | Vaidik                                                       |
| P4-1 auth/onboarding/profile                              | shop `components/profile.tsx`, `components/pin-map.tsx`, `save_shop_profile` RPC               | Vinayak; editable profile, GPS/map pin, weekly IST hours     |
| P4-2, P4-3 ledger/atomic FEFO                             | ledger migration and database tests                                                            | Vinayak                                                      |
| P4-4 purchase/inventory/alerts                            | shop `components/inventory.tsx`, `shop_inventory` / `add_stock` RPCs                           | Vinayak; named batches and sellable-stock alerts             |
| P4-5 sell/barcode/discount/payment/print                  | shop `components/checkout.tsx`, `lib/billing.ts`, invoice history and print CSS                | Vinayak; awaited scan, retained cart, idempotent retry       |
| P4-6 CSV dry-run/export                                   | shop `lib/csv.ts`, `components/csv-import.tsx` and tests                                       | Vinayak; catalog checks, preview and atomic import           |
| P4-7 prices/deals                                         | shop `components/deals.tsx`, set_price/create_deal/update_shop_deal                            | Vinayak; medicine/category deals                             |
| P4-8 Rx details/licence/pharmacist                        | create_invoice wrapper, checkout Rx fields, saved receipt snapshots                            | Vinayak; pharmacist-approved billing is a gate               |
| P4-9 hold/pickup/cancel/expiry                            | pickup migration, API worker, `components/history.tsx`, lifecycle race tests                   | Vinayak/Vaidik/Rohan                                         |
| P4-10 daily/expiry reports                                | `components/history.tsx`, owner-scoped date summary RPC                                        | Vinayak; flagged reports, IST ranges                         |
| P4-11 Hindi/help/pilot                                    | bilingual shop controls/help, `docs/shop-implementation.md`                                    | Vinayak; real-shop feedback remains a gate                   |

## Entities and database ownership

| Migration                     | Entities                                                                            |
| ----------------------------- | ----------------------------------------------------------------------------------- |
| Anjali `catalog/*catalog.sql` | medicines, stores, store_private, reference_prices                                  |
| Vinayak `ledger/*ledger.sql`  | batches, stock_movements, invoices, invoice_items, deals, reservations, store_stock |
| Vaidik `intel/*intel.sql`     | medicine_info                                                                       |

`catalog/*permissions.sql` sets table RLS, admin and shop-owner access, public
RPC execution and scoped backend permissions. `scripts/provision_api_roles.py`
creates login credentials separately from committed migration files.

## API route map

All routes live in `services/api/app/main.py`; request/response schemas live in
`models.py`; generated OpenAPI in `packages/contracts/openapi.yaml`.

| Route                                    | Implementation dependency                              | Owner  |
| ---------------------------------------- | ------------------------------------------------------ | ------ |
| POST /v1/scan/prescription               | ai.extract → matching.match → tokens.issue             | Vaidik |
| POST /v1/scan/strip                      | ai.extract → matching.match                            | Vaidik |
| POST /v1/match                           | matching + read-only catalog                           | Vaidik |
| POST /v1/basket/check                    | deterministic salt/Rx grouping                         | Vaidik |
| POST /v1/basket/optimize                 | repository.candidates → optimizer                      | Vaidik |
| GET /v1/medicines/{id}/info              | unknown/Rx guard → cache → OpenAI → scoped cache write | Vaidik |
| GET /v1/medicines/{id}/generic-explainer | known-medicine check + constrained content             | Vaidik |
| POST /v1/reservations                    | feature flag + known medicine + Rx token + reserve RPC | Vaidik |
| GET /health                              | service mode/status                                    | Vaidik |

## RPC and event map

Eight public read RPCs: `catalog/*public_rpcs.sql` (Anjali).
Stock/billing/deal/expiry RPCs: `ledger/*ledger.sql` (Vinayak).
Pickup confirmation and scheduler RPC: `ledger/*pickup.sql` (Vinayak).
Store onboarding: `catalog/*catalog.sql` (Anjali schema, Vinayak caller).
Realtime topic `availability`, events `stock_changed` / `deals_changed`:
ledger emits; customer page subscribes; payload contract in architecture doc.
No stock count is emitted.

## Integrations and flags

Supabase/Auth: both `lib/client.ts` adapters; schema/grants under catalog.
OpenAI: server-only `ai.py`; key/model in root environment.
PostGIS: catalog extension/indexes/RPC distance predicates.
Leaflet/OSM: customer `components/store-map.tsx`, attributed tiles.
WhatsApp: flagged `wa.me` text sharing; no prescription image attachment.
Vercel/Render/Railway: independent app builds/API Dockerfile.
Optional flags: customer `lib/features.ts`; shop env flags; API reservations flag.

## Excluded/future scope

No online payment processing, delivery, marketplace scraping, stock/overpricing
report submission, interaction checks, auto-substitution or dosage advice.
Delivery/riders/time slots, offline shop synchronization, purchase-bill OCR,
full accounting and multi-city expansion remain future scope per PRD §17.
