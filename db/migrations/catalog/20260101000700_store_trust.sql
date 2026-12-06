-- Owner: Anjali (P1 / pharmacist trust badge rules, P1-10)
-- Controlled badge vocabulary (displayed verbatim by the customer UI):
--   'Demo store'        synthetic data, never a trust claim
--   'Verified pharmacy' set only with verified=true (admin process, see
--                       docs/architecture.md); shop owners cannot set
--                       verified/badges through onboard_store at all.
alter table public.stores
  add constraint stores_badges_allowed
    check (badges <@ array['Demo store', 'Verified pharmacy']::text[]);
-- A demo-labelled store must never present as verified.
alter table public.stores
  add constraint stores_demo_never_verified
    check (source <> 'demo' or not verified);
-- Verified trust signal requires a named pharmacist.
alter table public.stores
  add constraint stores_verified_has_pharmacist
    check (not verified or pharmacist_name is not null);
