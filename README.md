<!-- Owner: Shared — Anjali (P1 / primary repository maintainer); Rohan, Vaidik, Vinayak -->

# Sasta Dawa

**Same medicine. Lower price. Near you.**

A runnable, owner-organized starter for the Lucknow medicine finder and shop
billing portal. Next.js customer and shop apps, FastAPI intelligence service,
Supabase/PostGIS schema, RLS, transactional ledger, generated contracts and tests.

## Quick start — no external credentials

Requirements: Node.js 22+, npm 10+, Python 3.11+ and `make`.

```bash
make setup
cp .env.example .env
cp apps/customer/.env.example apps/customer/.env.local
cp apps/shop/.env.example apps/shop/.env.local
make api
```

In a second terminal:

```bash
make dev
```

- Customer: http://localhost:3000 — reads the live catalog through Supabase RPCs.
- Shop: http://localhost:3001/shop — setup/sign-in shell; transactions need Supabase.
- API: http://localhost:8000/docs — matching, basket checks and optimization run on the live DB catalog.
- Health: http://localhost:8000/health.

There is no demo/mock mode: both apps and the API read the dataset seeded into
Supabase (see "Full local stack" below). Without a seeded database the
customer app lists no medicines and shows a load error with retry.

OCR and AI text require `OPENAI_API_KEY`; without it, the API returns an explicit
503 and the UI supports manual medicine entry. There is no fabricated OCR output.
Next.js reads each app's `.env.local`; FastAPI reads the root `.env`.
Restart processes after changing environment variables.

## Full local stack — stock, billing, Auth and Realtime

Install/start Docker (Supabase CLI uses containers), then:

```bash
make db
npx supabase status
```

This orders owner-managed SQL migrations, starts local Supabase and resets
the database to the schema (the SQL seed no longer inserts demo rows).
**Reset deletes local database data.** Studio is at http://localhost:54323.

1. Load the project dataset (`services/api/data_out`) into the fresh database:

   ```bash
   DATABASE_ADMIN_URL='postgresql://postgres:postgres@127.0.0.1:54322/postgres' \
     .venv/bin/python db/seed/import_dataset.py --commit
   ```

   This imports the 23 OSM pharmacy stores, the 150 stocked medicines from
   `medicine_normalized.csv` (or the full catalog with `--all-medicines`) and
   their `offers_dense.csv` stock as batches. Prices/quantities in
   `offers_dense.csv` are generated synthetic stock (seed 42, see
   `services/api/data_prep/generate_offers_dense.py`); store and medicine
   identities are real dataset rows. All imported medicines start as
   `rx_required=true` until a pharmacist classifies them
   (`rx_flags_needed.csv` lists the pending salt_keys).

2. Put the displayed API URL and **anon** key into both apps' `.env.local`.
3. Sign up in `/shop`, onboard a store, then add stock from the seeded catalog.
   Seeded OSM stores deliberately have no owner; new shop accounts own their
   newly onboarded stores.
4. For the API's live database mode, provision scoped logins:

   ```bash
   export DATABASE_ADMIN_URL='postgresql://postgres:postgres@127.0.0.1:54322/postgres'
   .venv/bin/python scripts/provision_api_roles.py
   ```

5. Set root `.env`:
   - `DATABASE_READONLY_URL`: connection URL using `sasta_api_reader`
   - `DATABASE_SERVICE_URL`: connection URL using `sasta_api_writer`
   - `RX_TOKEN_SECRET`: a random secret of at least 32 characters
   - `OPENAI_API_KEY`: your OpenAI key for OCR/OTC text (`OPENAI_MODEL` defaults to `gpt-4.1-mini`; `OPENAI_BASE_URL` can point at an OpenAI-compatible provider such as OpenRouter for testing)
6. Restart the API/apps. Search the medicine in the customer app, sell it from
   the shop, and watch its prices/availability refresh.

Generate a token secret:

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(48))"
```

Never use a service-role key in browser environment variables. The starter API
uses separate scoped database roles, not the Supabase service-role bypass.
The public anon key is intentionally browser-visible.

## Team & File Ownership

| Team member                | PRD role                           | Owned files/modules                                                                                  |
| -------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Anjali (P1)**            | Data & Platform, contract keeper   | `db/migrations/catalog/**`, `db/seed/**`, `supabase/**`, `packages/contracts/**`; platform/RLS tests |
| **Rohan (P2)**             | Customer App & design system       | `apps/customer/**`, `packages/ui-tokens/**`, `playwright.config.ts`                                  |
| **Vaidik (P3)**            | Intelligence Services              | `services/api/**`, `db/migrations/intel/**`; API/OCR/matching/optimizer/token tests                  |
| **Vinayak (P4)**           | Shop Portal & Ledger               | `apps/shop/**`, `db/migrations/ledger/**`; ledger/concurrency/CSV tests                              |
| **Shared; Anjali primary** | Repository infrastructure          | Root configs, dependency lock, `Makefile`, `scripts/**`, `.github/**`, `docs/**`, this README        |
| **Anjali + Vinayak**       | Cross-module database verification | `db/tests/test_database.py`                                                                          |

Every authored file carries an owner header. JSON/JSON-manifest files use
`_owner` metadata because comments would invalidate their syntax. Generated
TypeScript/OpenAPI files carry generated ownership headers. Dependency packages,
build outputs and caches are ignored, not team-owned source.

## Repository map

```text
apps/customer/           Customer search, detail, review, basket, map and optional features
apps/shop/               Shop Auth, onboarding, inventory, billing, CSV, deals, pickup
services/api/app/        Routes, models, configuration, DB adapter, OpenAI vision, matching, optimizer, tokens
services/api/tests/      Guardrails and optimizer property tests
packages/contracts/     OpenAPI, generated API/DB types, shared models
packages/ui-tokens/     Tailwind colors, spacing and typography
db/migrations/catalog/  Catalog, stores, reference prices, public RPCs, RLS and grants
db/migrations/ledger/   Ledger, atomic invoices, deals, holds and pickup lifecycle
db/migrations/intel/    Cached AI medicine information
db/seed/                Synthetic seed, licensed CSV importer, OSM importer
db/tests/               RPC/RLS/expiry/rollback/concurrent-sale integration tests
supabase/               Local Supabase configuration
scripts/                Migration assembly, contracts, scoped roles and repository export
docs/                   PRD, architecture, requirement mapping and full-file export
```

**Every file's full path and complete code:** [docs/repository-files.md](docs/repository-files.md).
This generated document begins with the directory tree and includes complete
file contents, including the dependency lock. It excludes itself, secrets and
ignored build/dependency artifacts.

## Commands

| Command                                                | Purpose                                                      |
| ------------------------------------------------------ | ------------------------------------------------------------ |
| `make setup`                                           | Install npm workspaces and Python virtual environment        |
| `make dev`                                             | Both Next.js dev servers                                     |
| `make api`                                             | FastAPI with reload                                          |
| `npm run build`                                        | Production builds for both web apps                          |
| `npm run typecheck`                                    | Strict TypeScript checks                                     |
| `npm test`                                             | Customer freshness and shop CSV tests                        |
| `.venv/bin/pytest services/api/tests`                  | API tests and optimizer properties                           |
| `npx playwright install chromium && npm run test:e2e`  | Browser journey                                              |
| `npm run lint`                                         | ESLint and formatting checks                                 |
| `npm run format`                                       | Format supported source files                                |
| `.venv/bin/ruff check services/api scripts db/seed`    | Python lint                                                  |
| `npm run db:start` / `npm run db:reset`                | Local Supabase lifecycle                                     |
| `make contracts`                                       | Export OpenAPI and generate TypeScript API types             |
| `DATABASE_URL=… .venv/bin/python scripts/perf_rpcs.py` | Measure public-RPC p95 + EXPLAIN seq scans (needs loaded DB) |
| `npm run docs:files`                                   | Rebuild full-code documentation                              |

Database integration tests (use a disposable local database):

```bash
TEST_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:54322/postgres' \
  .venv/bin/pytest db/tests
```

Regenerate Supabase database types as well:

```bash
CONTRACT_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:54322/postgres?sslmode=disable' \
  .venv/bin/python scripts/export_contracts.py
```

CI checks application builds, types, lint and contract drift. Automated test
execution in CI is currently disabled; tests remain available locally.

## Contracts and behavior

- [PRD](docs/PRD.md), [requirement-to-file map](docs/requirements.md),
  [architecture and tradeoffs](docs/architecture.md).
- [Shop implementation, new RPC handoff and pilot acceptance](docs/shop-implementation.md).
- All eight public read RPCs and all nine PRD API routes are defined.
- Exact quantities and licence/GSTIN data are unavailable to anonymous clients.
- Purchases/adjustments/sales append movements. Sales lock the store and batches,
  use FEFO, and roll back the entire invoice on shortage.
- `store_stock.qty` includes the complete ledger. Public availability excludes
  expired batches at query time, even across midnight.
- Active percentage deals apply consistently to public quotes and invoices.
  Non-stacking rule: use the highest active discount.
- All prices/quantities use **catalog packs**, not individual tablets.
- Rx browsing is allowed. Shop sales require the pharmacist's verification
  reference; scanned tokens only cover confidently matched IDs for 15 minutes.
  OCR does not establish prescription authenticity.
- Unmatched OCR items must be corrected or explicitly removed; the review
  confirmation is required before adding the list to the basket.
- Images are bounded and parsed in memory rather than using disk-spooling uploads.
  OpenAI processes their content externally; images are not saved by this service.
- Realtime sends IDs/timestamps only. Customer clients refetch limited public
  projections. A 30-second fallback refresh also catches expiry/disconnections.

## Optional features

All default off except accessibility. Set the corresponding
`NEXT_PUBLIC_ENABLE_*` values in the relevant app:
`SHARING`, `OFFLINE`, `TRACKER`, `STRIP_SCAN`, `RESERVATIONS`, `REPORTS`.

Reservations also require API `ENABLE_RESERVATIONS=true` and live DB credentials.
The running API releases expired holds every 30 seconds; pending reservations
can be cancelled or atomically converted to a cash invoice in the shop portal.
Keep that worker running when reservations are enabled.

Offline results and a refill date are opt-in local-storage features, not offline
shop synchronization. UI Hindi support covers primary journey/shop labels;
complete medical/localization review remains a pilot acceptance task.

## Data import and administration

The dataset seed (`db/seed/import_dataset.py`) loads the prepared dataset in
`services/api/data_out`: OSM pharmacy stores, the stocked subset of the
normalized brand catalog, and its deterministic synthetic offers (labelled by
generator seed, not presented as real-time shop inventory).

```bash
# Bridge P3's normalized catalog (services/api/data_out/) into importer format.
# Dry-run only: prints a QA report and writes git-ignored catalog_prepared.csv.
# Defaults: curated 10,000-row slice, Jan Aushadhi group as category where
# mapped (else Uncategorized). No repo dataset provides Rx status, so unknown
# salt_keys default to rx_required=true; pass a pharmacist-confirmed
# --rx-map salt_key,rx_required,schedule CSV to override per salt_key.
.venv/bin/python db/seed/prepare_catalog.py

# No repo dataset provides Rx status. Generate the pharmacist worklist for the
# prepared slice (one row per salt_key), fill rx_required/schedule, validate,
# then rebuild the catalog with --rx-map (blank rows keep the safe default).
.venv/bin/python db/seed/prepare_rx_worklist.py
.venv/bin/python db/seed/prepare_rx_worklist.py --validate db/seed/rx_worklist.csv
.venv/bin/python db/seed/prepare_catalog.py --rx-map db/seed/rx_worklist.csv

# Reference prices (Jan Aushadhi ceilings): dry-run QA report by default.
# One row per (salt_key, drug_code); conflicting MRPs across packs/forms are
# reported and preserved, not collapsed (see docs/architecture.md).
.venv/bin/python db/seed/import_reference_prices.py

.venv/bin/python db/seed/import_catalog.py catalog.csv \
  --source 'dataset provenance' --licence 'verified reuse licence'
# Add --commit only after reviewing the printed QA report.
.venv/bin/python db/seed/import_osm.py pharmacies-overpass.json

# Stores + demo offers (CSV path: pharmacies only by default, verified=false
# forced, OSM store_ids preserved). Offers load as batches + purchase
# movements, never direct store_stock inserts; run once after a DB reset.
# Force-include offer medicines in the slice first (see prepare_catalog.py):
.venv/bin/python db/seed/prepare_catalog.py \
  --include-medicines services/api/data_out/offers_dense.csv
.venv/bin/python db/seed/import_osm.py services/api/data_out/stores_osm.csv
.venv/bin/python db/seed/import_demo_offers.py
```

Imports require `DATABASE_ADMIN_URL` only when committing. Catalog CSV columns
are described by the importer's validation: brand, generic_name, composition
(JSON array), strength, form, pack_size, manufacturer, category, rx_required
(explicit true/false), mrp; optional schedule, barcode, is_jan_aushadhi.
OpenStreetMap data requires ODbL attribution and shop verification.

Administrators use Supabase Studio or a trusted Auth account with
`app_metadata.role=admin`; users cannot assign themselves this role.
Do not expose platform administrator credentials in the web apps.

## Deployment

- Vercel: separate projects for `apps/customer` and `apps/shop`, install from the
  workspace root; configure each app's public environment values.
- Customer reads live Supabase RPCs only; provide live Supabase configuration
  at build time and seed the dataset before launch.
- API: `docker build -f services/api/Dockerfile -t sasta-api .`, then run with
  production env. It rejects a missing/weak token secret or DB config.
- Supabase: review migrations, `npm run db:prepare`, link the correct project,
  and `npx supabase db push`. Provision scoped logins separately.
- Set CORS to actual customer/shop origins. Use TLS database connections for
  hosted environments and a secret manager for production values.
- Monitor structured API request IDs/status/latency, database RPC latency and
  Realtime propagation. Configure database backup retention for your plan and
  rehearse restoration into staging; free-tier backup capabilities vary.

This is a functioning starter, not a claim of completed clinical validation or
pilot acceptance. The ≥2,000 licensed catalog, labelled OCR evaluation, verified
pilot shops, production load/Realtime metrics, full Hindi localization and
pharmacist-approved GST/scheduled-drug billing remain the PRD's release gates.
