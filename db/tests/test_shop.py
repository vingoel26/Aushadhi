# Owner: Vinayak (P4 / owner-scoped shop acceptance and concurrency tests)
"""Requires disposable seeded Supabase, identical to test_database.py."""
import json
import os
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import psycopg
import pytest

URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL required")
MED = "10000000-0000-4000-8000-000000000001"
RX = "10000000-0000-4000-8000-000000000003"


def login(db, owner):
    db.execute("set local role authenticated")
    db.execute("select set_config('request.jwt.claims',%s,true)",
               (json.dumps({"sub": owner, "role": "authenticated"}),))


@pytest.fixture
def shop():
    owner, store = str(uuid4()), str(uuid4())
    with psycopg.connect(URL) as db:
        db.execute("insert into auth.users(id) values(%s)", (owner,))
        db.execute("insert into public.stores(id,owner_id,name,address,pincode,phone,geog,source,pharmacist_name)"
                   " values(%s,%s,'Test pharmacy','Lucknow','226001','9999999999',"
                   "extensions.st_setsrid(extensions.st_makepoint(80.95,26.85),4326),'demo','Pharmacist')",
                   (store, owner))
        db.execute("insert into public.store_private values(%s,'TEST-LICENCE',null)", (store,))
    return owner, store


def stock(db, store, qty, days=10, batch="B", price=10, med=MED):
    return db.execute("select public.add_stock(%s,%s,%s,current_date+%s,%s,1,%s,100)",
                      (store, med, batch, days, qty, price)).fetchone()[0]


def sale(db, store, items, **kwargs):
    return db.execute("select public.create_shop_invoice(%s,%s,%s::jsonb,'cash',null,%s,%s::jsonb)",
                      (store, kwargs.get("request", str(uuid4())), json.dumps(items),
                       kwargs.get("discount", 0), json.dumps(kwargs.get("rx")))).fetchone()[0]


def test_fefo_receipt_and_idempotent_retry(shop):
    owner, store = shop
    request = str(uuid4())
    with psycopg.connect(URL) as db:
        login(db, owner)
        early = stock(db, store, 2, days=10, batch="EARLY", price=10)
        stock(db, store, 5, days=20, batch="LATE", price=20)
        items = [{"medicine_id": MED, "qty": 3}]
        result = sale(db, store, items, request=request, discount=1)
        assert result["total"] == 39
        assert next(i for i in result["items"] if i["batch_id"] == str(early))["qty"] == 2
        assert result["receipt"]["store"]["licence_no"] == "TEST-LICENCE"
        assert sale(db, store, items, request=request, discount=1)["id"] == result["id"]
        assert db.execute("select count(*) from public.invoices where store_id=%s", (store,)).fetchone()[0] == 1
        db.execute("reset role")
        db.execute("update public.stores set name='Changed' where id=%s", (store,))
        login(db, owner)
        saved = db.execute("select public.shop_invoice(%s,%s)", (store, result["id"])).fetchone()[0]
        assert saved["receipt"]["store"]["name"] == "Test pharmacy"


def test_concurrent_owner_last_unit(shop):
    owner, store = shop
    with psycopg.connect(URL) as db:
        login(db, owner)
        stock(db, store, 1)

    def attempt(_):
        try:
            with psycopg.connect(URL) as db:
                login(db, owner)
                sale(db, store, [{"medicine_id": MED, "qty": 1}])
            return True
        except psycopg.errors.RaiseException:
            return False

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(attempt, range(2))) == [False, True]
    with psycopg.connect(URL) as db:
        assert db.execute("select qty from public.store_stock where store_id=%s", (store,)).fetchone()[0] == 0
        assert db.execute("select sum(qty) from public.stock_movements where store_id=%s", (store,)).fetchone()[0] == 0


def test_bulk_rollback_and_direct_writes_denied(shop):
    owner, store = shop
    with psycopg.connect(URL) as db:
        login(db, owner)
        batch = stock(db, store, 2)
    with psycopg.connect(URL) as db:
        login(db, owner)
        with pytest.raises(psycopg.Error):
            db.execute("insert into public.stock_movements(store_id,batch_id,type,qty) values(%s,%s,'purchase',5)",
                       (store, batch))
    with psycopg.connect(URL) as db:
        login(db, owner)
        rows = [{"store_id": store, "medicine_id": MED, "batch_no": "CSV", "expiry": "2099-01-01",
                 "qty": 1, "purchase_price": 1, "selling_price": 2, "mrp": 3}]
        with pytest.raises(psycopg.Error):
            db.execute("select public.add_stock_bulk(%s::jsonb)", (json.dumps(rows + [{**rows[0], "qty": -1}]),))
    with psycopg.connect(URL) as db:
        assert db.execute("select count(*) from public.batches where store_id=%s and batch_no='CSV'",
                          (store,)).fetchone()[0] == 0


def test_rx_whitespace_rejected_and_valid_reference_accepted(shop):
    owner, store = shop
    with psycopg.connect(URL) as db:
        login(db, owner)
        stock(db, store, 2, med=RX)
    with psycopg.connect(URL) as db:
        login(db, owner)
        with pytest.raises(psycopg.errors.RaiseException, match="prescription"):
            sale(db, store, [{"medicine_id": RX, "qty": 1}], rx={"verified_by": " ", "reference": " "})
    with psycopg.connect(URL) as db:
        login(db, owner)
        assert sale(db, store, [{"medicine_id": RX, "qty": 1}],
                    rx={"verified_by": "Pharmacist", "reference": "record-1"})["total"] == 10


def test_profile_hours_and_cross_store_read(shop):
    owner, store = shop
    hours = {"weekly": [{"closed": False, "from": "09:00", "to": "21:00"} for _ in range(7)]}
    with psycopg.connect(URL) as db:
        login(db, owner)
        assert str(db.execute("select public.save_shop_profile(%s,'Updated','Address','226001','9999999999',"
                              "26.85,80.95,'Pharmacist','LIC',null,%s::jsonb)",
                              (store, json.dumps(hours))).fetchone()[0]) == store
        assert db.execute("select hours from public.stores where id=%s", (store,)).fetchone()[0] == hours
    with psycopg.connect(URL) as db:
        login(db, str(uuid4()))
        with pytest.raises(psycopg.errors.RaiseException, match="Forbidden"):
            db.execute("select public.shop_inventory(%s)", (store,))


def test_deal_price_and_negative_adjustment(shop):
    owner, store = shop
    with psycopg.connect(URL) as db:
        login(db, owner)
        batch = stock(db, store, 3, price=10)
        db.execute("select public.create_deal(%s,%s,null,10,now()-interval '1 hour',now()+interval '1 hour')",
                   (store, MED))
        db.execute("select public.create_deal(%s,%s,null,20,now()-interval '1 hour',now()+interval '1 hour')",
                   (store, MED))
        assert sale(db, store, [{"medicine_id": MED, "qty": 1}])["total"] == 8
    with psycopg.connect(URL) as db:
        login(db, owner)
        with pytest.raises(psycopg.errors.RaiseException, match="Insufficient"):
            db.execute("select public.adjust_stock(%s,%s,-3)", (store, batch))


def test_concurrent_cancel_and_confirm_release_once(shop):
    owner, store = shop
    with psycopg.connect(URL) as db:
        login(db, owner)
        stock(db, store, 1)
        db.execute("reset role")
        db.execute("set local role sasta_intel")
        reservation = db.execute("select id from public.reserve_item(%s,%s,1,'test-contact')",
                                 (store, MED)).fetchone()[0]

    def act(confirm):
        try:
            with psycopg.connect(URL) as db:
                login(db, owner)
                if confirm:
                    db.execute("select public.confirm_reservation(%s,'cash')", (reservation,))
                else:
                    db.execute("select public.release_reservation(%s,false)", (reservation,))
        except psycopg.errors.RaiseException as exc:
            assert "not active" in str(exc)

    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(act, [False, True]))
    with psycopg.connect(URL) as db:
        state = db.execute("select status from public.reservations where id=%s", (reservation,)).fetchone()[0]
        qty = db.execute("select qty from public.store_stock where store_id=%s", (store,)).fetchone()[0]
        assert (state, qty) in [("confirmed", 0), ("cancelled", 1)]
        assert db.execute("select count(*) from public.stock_movements where ref_id=%s and type='reservation_release'",
                          (reservation,)).fetchone()[0] == 1


def test_expired_batch_not_sold_and_failed_invoice_rolls_back(shop):
    owner, store = shop
    with psycopg.connect(URL) as db:
        login(db, owner)
        batch = stock(db, store, 2)
        db.execute("reset role")
        db.execute("update public.batches set expiry_date=current_date-1 where id=%s", (batch,))
    with psycopg.connect(URL) as db:
        login(db, owner)
        with pytest.raises(psycopg.errors.RaiseException, match="Insufficient"):
            sale(db, store, [{"medicine_id": MED, "qty": 1}])
    with psycopg.connect(URL) as db:
        assert db.execute("select count(*) from public.invoices where store_id=%s", (store,)).fetchone()[0] == 0
        assert db.execute("select qty from public.store_stock where store_id=%s", (store,)).fetchone()[0] == 2


def test_weekly_open_state_at_india_boundary():
    hours = {"weekly": [{"closed": False, "from": "09:00", "to": "21:00"} for _ in range(7)]}
    with psycopg.connect(URL) as db:
        assert db.execute("select public.shop_is_open(%s::jsonb,'2026-12-07T03:30:00Z')",
                          (json.dumps(hours),)).fetchone()[0] is True
        assert db.execute("select public.shop_is_open(%s::jsonb,'2026-12-07T15:30:00Z')",
                          (json.dumps(hours),)).fetchone()[0] is False


def test_same_request_concurrently_creates_one_invoice(shop):
    owner, store = shop
    request = str(uuid4())
    with psycopg.connect(URL) as db:
        login(db, owner)
        stock(db, store, 5)

    def attempt(_):
        with psycopg.connect(URL) as db:
            login(db, owner)
            return sale(db, store, [{"medicine_id": MED, "qty": 1}], request=request)["id"]

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(attempt, range(2)))
    assert results[0] == results[1]
    with psycopg.connect(URL) as db:
        assert db.execute("select qty from public.store_stock where store_id=%s", (store,)).fetchone()[0] == 4
