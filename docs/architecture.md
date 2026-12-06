<!-- Owner: Shared — Anjali (P1 / architecture keeper), Rohan, Vaidik, Vinayak -->

# Architecture and contract decisions

## Service boundaries

Customer → public Supabase RPCs and FastAPI. Shop → Supabase Auth and
authenticated write RPCs. API → read-only SQL login and a separate scoped writer.
Only the database is shared. No API credentials are embedded in browser code.

Next.js apps are independently buildable/deployable. Workspace packages provide
shared types and design tokens without coupling app deployment.

## Data flow

1. Purchase creates/upserts a batch and appends a positive movement.
2. The movement guard locks the batch and prevents negative aggregate stock.
3. A trigger refreshes the store/medicine summary and broadcasts invalidation.
4. Customer refetches public prices. Public prices join nonexpired positive
   batches and active deals; exact quantities are reduced to buckets.
5. Invoice RPC holds a transaction-scoped per-store advisory lock, then locks
   FEFO batches. All items must succeed or the whole transaction rolls back.

The per-store lock trades throughput for simple lock ordering and deterministic
integrity. This is suitable for a small billing portal, not a global ERP.
Bulk imports sort by store ID to avoid cross-store lock inversion.

Stock summary totals deliberately include expired movement history so the
ledger-equals-stock invariant remains exact. Public queries filter expiry on
every read, not only when a trigger happens to run.

## Realtime contract adaptation

Raw `postgres_changes` on `store_stock` conflicts with both “RPC-only public
reads” and “never reveal exact quantities”. This starter uses Supabase public
**broadcast** instead:

| Topic        | Event         | Payload                           |
| ------------ | ------------- | --------------------------------- |
| availability | stock_changed | store_id, medicine_id, updated_at |
| availability | deals_changed | store_id                          |

All prices/availability are refetched via public RPC. A broadcast is an
invalidation hint, never a trusted source of stock/price data. The client also
refreshes every 30 seconds to cover disconnected sockets and midnight expiry.
Live propagation needs an end-to-end Supabase measurement before release.

## Prescription privacy and gating

Multipart uploads are streamed into a size-bounded in-memory buffer. The parser
does not use file spooling. Request bodies/images/patient identifiers are not
logged. OCR prompts request medicine fields only; raw_text is reconstructed
from those fields. OpenAI receives the image, so its applicable data-use terms
must be considered when choosing a deployment/tier.

Only confidently matched catalog IDs enter an HMAC-signed 15-minute token.
Ambiguous items remain null and require review. A corrected item cannot gain
coverage just by changing the client list: reservation verification checks the
signed medicine IDs. A scan is evidence of extraction, not clinical authenticity;
the pharmacist must check the original prescription at pickup/purchase.

Unknown medicines return 404. AI info is OTC-only. Dosage-bearing AI text fails
the output guard. Generic explanations never trigger automatic substitution.
No patient/accounting information is put in demo fixtures.

## Optimizer interpretation

Cheapest chooses the minimum price per distinct requested medicine. Nearest
requires a complete single store. Balanced enumerates all singles/pairs and
minimizes Appendix B's score. Partial maximizes covered distinct medicines,
then minimizes straight-line distance. Duplicate basket entries aggregate.
Missing full plans are omitted instead of inventing coverage.

The frozen public contract exposes buckets, not exact available quantities.
Thus plans are price/availability estimates, not quantity guarantees. Only a
transactional reservation or shop invoice can confirm quantity. This limitation
is explicit in the customer results.

## Reservations

Only `sasta_intel` can call `reserve_item`; the API verifies Rx coverage first.
Holds append negative movements and remember their batches via ref_id.
Cancellation/expiry appends positive releases exactly once. Pickup releases the
hold and creates an invoice in a single locked transaction; failure restores
the original hold. An API lifespan worker runs expiry every 30 seconds. Multiple
workers are safe because state is rechecked after the store lock.

## Role matrix

| Role                     | Reads                                           | Writes                                                           |
| ------------------------ | ----------------------------------------------- | ---------------------------------------------------------------- |
| anon/customer            | Public RPC projections                          | None                                                             |
| authenticated shop owner | Own stores/private/ledger rows plus public RPCs | Guarded RPCs for own store                                       |
| trusted admin            | All platform tables                             | Catalog/store administration; append-only ledger remains guarded |
| sasta_reader             | Catalog/stores/stock/info plus public RPCs      | None                                                             |
| sasta_intel              | Cached medicine_info                            | Cache upserts, reserve/expiry RPCs                               |

Scoped login roles inherit these group roles. SQL SECURITY DEFINER functions
use an empty search_path and schema-qualified objects. Anonymous table access
and default PUBLIC function execution are revoked.

## RPC performance audit (P1-6, pre-measurement)

Indexes present: `medicines` GIN `search_tsv`, GIN trigram `brand`,
`(salt_key, form)`; `stores` GIST `geog` + owner; `store_stock` PK
`(store_id, medicine_id)`; `batches` unique `(store_id, medicine_id, …)`
(left-prefix serves store+medicine lookups); `stock_movements(batch_id)`.
`scripts/perf_rpcs.py` measures all eight public RPCs (p50/p95 vs the
500 ms target, plus `EXPLAIN` seq-scan report) once the Step 1/4 data is
loaded — seed-only numbers are not evidence. Static hot spots to confirm
by measurement before any rewrite:

- `search_medicines`: OR across tsvector/ILIKE/trigram/barcode/category
  predicates defeats single-index scans, and the lateral
  `medicine_store_prices()` runs per matching medicine before `LIMIT`.
  Candidate fix if measured hot: materialise the limited id page first,
  then compute prices only for that page (additive, output unchanged).
- `effective_price()` (ledger, per batch): joins `deals` by
  `(store_id, medicine_id|category)` with no `deals` index; deals are
  few per store at pilot scale. Candidate: `deals(store_id, medicine_id)`.
- `batch_qty()` is a correlated sum over movements (indexed by batch);
  `medicine_store_prices` may evaluate it twice per batch and
  `refresh_stock` three times (write path, Vinayak's domain).

## Pharmacist trust badges (P1-10)

Controlled vocabulary, displayed verbatim by the customer UI
(`badges.join(" · ")`, plus a `DEMO` suffix for `source='demo'`):

| Badge               | Rule                                                                                                                                                                                                                                                |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Demo store`        | Synthetic data only; seeded demo stores carry it. Never a trust claim.                                                                                                                                                                              |
| `Verified pharmacy` | Only together with `verified=true`, set by an admin after checking the licence collected in `store_private` and a named `pharmacist_name`. OSM/demo stores have no `store_private` row and cannot be verified until pilot verification creates one. |

Enforcement: `20260101000700_store_trust.sql` CHECKs (badge vocabulary,
demo ⇒ never verified, verified ⇒ pharmacist named). Shop owners cannot
set `verified`/`badges` at all — `onboard_store` does not accept them and
`admin_all` is the only broad write policy. Remaining admin process
(licence check before flipping `verified`) is documented here, not
expressible as a CHECK across tables.

## Reference prices (P1-4) — known contract gap

`db/seed/import_reference_prices.py` loads one `reference_prices` row per
`(salt_key, Jan Aushadhi drug_code)` with provenance in `source`. 55
salt_keys have conflicting MRPs across packs/forms (e.g. pregabalin:75mg
10's at both 22.69 and 24.96; tramadol:50mg as a 1 ml injection and as
10's tablets). Neither `salt_key` nor `reference_prices` carries form or
pack/unit size, so collapsing to one ceiling per salt would destroy
information. Until a `contract-change` (additive `form`/`unit_size`
columns, then ceiling semantics in `generic_alternatives`) is agreed with
Rohan/Vaidik, `savings_pct` stays MRP-based and no RPC reads ceilings.
The importer reports every conflict instead of dropping rows silently.

## Starter scope and release gates

The repository supplies actual implementation paths, not simulated invoices or
fake model responses. It does not assert that the PRD's 2,000-record catalog,
~100-line labelled OCR evaluation, free-tier quota budget, p95 targets, pilot
verification or billing compliance have already been achieved.

Currently open/closed status is nullable unless the store supplies a manual
`hours.open` value. A full timezone-aware weekly-hours editor, image-rich
merchandising, complete translations, automated precompute scheduling and
offline service-worker caching are later refinements of the provided modules.
The PWA manifest supports a shell; it does not promise a full offline app.

Rate limiting and the small info cache are per API process. Run an edge limiter
for multi-instance deployments. Hosted provider failures are explicit errors;
the system does not silently switch live data to fixtures.

## Contract workflow

Change request label: `contract-change`. Include affected SQL/OpenAPI/types,
compatible rollout, ownership and test updates. Tag Anjali as keeper and all
affected owners. New optional fields are additive; changing required shapes or
semantics needs agreement before merging.
