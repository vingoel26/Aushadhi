# Owner: Vaidik (P3 / matching, optimizer and privacy guardrails)
import asyncio
import json
from types import SimpleNamespace
from uuid import UUID
import httpx
import pytest
import time
import jwt
from fastapi import HTTPException
from fastapi.testclient import TestClient
from hypothesis import given, strategies as st
from app import ai, matching, repository, tokens
from app import main as api_main
from app.main import app, limits
from app.models import Optimize
from app.optimizer import optimize

client = TestClient(app)
# Stub catalog/offers are verbatim dataset rows (medicine_normalized.csv,
# offers_dense.csv in services/api/data_out). The API has no demo mode; these
# tests stub the repository's DB adapter instead of a live database.
MID = "f5fea0b0-fff7-5ea5-874b-13fca6b2a780"  # aeldolo 650mg tablet
SIBLING_ID = "1a8b906f-391c-5a3e-bcab-b12be1a4fb51"  # lupipara 650mg tablet
RX_ID = "12c46b37-a156-530e-98a8-141f35159104"  # zedmox 500mg capsule
CATALOG = [
    {"medicine_id": MID, "brand": "aeldolo 650mg tablet", "generic_name": "paracetamol",
     "composition": [{"salt": "paracetamol", "strength": "650 mg"}],
     "salt_key": "paracetamol:650mg", "strength": "650 mg", "form": "tablet",
     "pack_size": "strip of 10 tablets", "manufacturer": "aelida healthcare",
     "category": "analgesic/antipyretic/anti-inflammatory", "mrp": 18.0,
     "rx_required": False, "is_jan_aushadhi": False},
    {"medicine_id": SIBLING_ID, "brand": "lupipara 650mg tablet", "generic_name": "paracetamol",
     "composition": [{"salt": "paracetamol", "strength": "650 mg"}],
     "salt_key": "paracetamol:650mg", "strength": "650 mg", "form": "tablet",
     "pack_size": "strip of 10 tablets", "manufacturer": "lupin ltd",
     "category": "analgesic/antipyretic/anti-inflammatory", "mrp": 15.39,
     "rx_required": False, "is_jan_aushadhi": False},
    {"medicine_id": RX_ID, "brand": "zedmox 500mg capsule", "generic_name": "amoxycillin",
     "composition": [{"salt": "amoxycillin", "strength": "500 mg"}],
     "salt_key": "amoxycillin:500mg", "strength": "500 mg", "form": "capsule",
     "pack_size": "strip of 10 capsules", "manufacturer": "zedwell private limited",
     "category": "antibiotics", "mrp": 59.65, "rx_required": True, "is_jan_aushadhi": False},
]
OFFERS = [
    {"medicine_id": MID, "store_id": "f3937bf6-e95e-585c-a464-08b138f5aa2e", "price": 11.80,
     "mrp": 18.0, "availability": "in_stock", "distance_km": 5.0277},
    {"medicine_id": MID, "store_id": "df07a72a-986a-57b9-a9db-e3aa466679f2", "price": 12.28,
     "mrp": 18.0, "availability": "in_stock", "distance_km": 6.254},
    {"medicine_id": RX_ID, "store_id": "532d5854-f9a8-5490-9c82-c60e398e6c93", "price": 31.55,
     "mrp": 59.65, "availability": "in_stock", "distance_km": 3.2411},
]


def _stub_medicine(medicine_id):
    found = next((m for m in CATALOG if m["medicine_id"] == str(medicine_id)), None)
    if not found:
        raise HTTPException(404, "Unknown medicine")
    return found


@pytest.fixture(autouse=True)
def stub_repository(monkeypatch):
    monkeypatch.setattr(repository, "catalog", lambda: [dict(m) for m in CATALOG])
    monkeypatch.setattr(repository, "candidates",
                        lambda ids, lat, lng, radius: [dict(o) for o in OFFERS
                                                       if str(o["medicine_id"]) in {str(i) for i in ids}
                                                       and o["distance_km"] <= radius])
    monkeypatch.setattr(repository, "medicine", _stub_medicine)
    monkeypatch.setattr(repository, "cached_info", lambda medicine_id: None)
    monkeypatch.setattr(repository, "save_info", lambda *args: None)


def test_health_and_unknown_refusal():
    assert client.get("/health").json()["mode"] == "live"
    assert client.get("/v1/medicines/00000000-0000-4000-8000-000000000000/info").status_code == 404


def test_strength_conflict_and_ambiguity_require_review():
    data = repository.catalog()
    assert matching.match("aeldolo 250 mg tablet", data).medicine_id is None
    assert matching.match("?mox 500", data).medicine_id is None


def test_tokens_cover_only_scanned_ids():
    token = tokens.issue([MID])
    tokens.verify(token, UUID(MID))
    with pytest.raises(HTTPException):
        tokens.verify(token, "10000000-0000-4000-8000-000000000003")
    with pytest.raises(HTTPException):
        tokens.verify(token+"changed", MID)
    expired = jwt.encode({"iss": "sasta-dawa", "aud": "reservation", "iat": int(time.time())-100,
                          "exp": int(time.time())-10, "medicine_ids": [MID], "jti": "expired"},
                         tokens.key(), algorithm="HS256")
    with pytest.raises(HTTPException):
        tokens.verify(expired, MID)


def test_upload_size_and_manual_fallback():
    limits.clear()
    response = client.post("/v1/scan/prescription", files={"image": ("test.png", b"\x89PNG\r\n\x1a\n", "image/png")})
    assert response.status_code == 503
    assert "manually" in response.json()["detail"]
    response = client.post("/v1/scan/prescription", files={"image": ("big.png", b"x"*6_000_000, "image/png")})
    assert response.status_code == 413


@given(st.integers(min_value=1, max_value=100))
def test_plan_totals_and_no_invented_offers(qty):
    request = Optimize(items=[{"medicine_id": MID, "qty": qty}], lat=26.8467, lng=80.9462)
    data = repository.catalog()
    rows = repository.candidates([MID], request.lat, request.lng, 10)
    plans = optimize(request, rows, data)
    cheapest = next(p for p in plans if p.plan_id == "cheapest")
    assert cheapest.total == pytest.approx(11.80*qty)
    for plan in plans:
        assert plan.total == sum(s.subtotal for s in plan.stores)
        assert not plan.missing
        for store in plan.stores:
            assert any(str(store.store_id) == str(row["store_id"]) for row in rows)


@given(st.integers(min_value=1, max_value=100))
def test_plans_are_disjoint_and_balanced_respects_appendix_b(qty):
    request = Optimize(items=[{"medicine_id": MID, "qty": qty}], lat=26.8467, lng=80.9462)
    plans = optimize(request, repository.candidates([MID], request.lat, request.lng, 10),
                     repository.catalog())
    for plan in plans:
        store_ids = [store.store_id for store in plan.stores]
        item_ids = [item.medicine_id for store in plan.stores for item in store.items]
        assert len(store_ids) == len(set(store_ids))
        assert len(item_ids) == len(set(item_ids))

    def score(plan):
        return plan.total + 8*plan.total_distance_km + 15*(len(plan.stores)-1)

    balanced = next(p for p in plans if p.plan_id == "balanced")
    nearest = next(p for p in plans if p.plan_id == "nearest")
    assert len(balanced.stores) <= 2
    assert score(balanced) <= score(nearest)


def test_matching_normalizes_pharmacy_shorthand_and_strength_units():
    assert matching.normalize("Tab. 500 MG") == "tablet 500 mg"
    assert matching.strengths("500 mg") == matching.strengths("500MG") == {"500mg"}
    assert matching.strengths("250 mcg") == matching.strengths("250 µg") == {"250ug"}
    assert matching.requested_forms("1 TAB") == {"tablet"}


def test_matching_keeps_uncertainty_and_non_latin_text():
    single = [dict(CATALOG[0], medicine_id=UUID(MID))]
    assert matching.match("aeldolo 650mg tablet", single).medicine_id == UUID(MID)
    # The "?" must be the reason for not selecting, not a low score.
    assert matching.match("?aeldolo 650mg tablet", single).medicine_id is None
    assert matching.normalize("पैरासिटामोल 500") != ""


def test_basket_check_groups_salts_and_flags_rx():
    response = client.post("/v1/basket/check",
                           json={"medicine_ids": [MID, SIBLING_ID, RX_ID]})
    assert response.status_code == 200
    body = response.json()
    assert body["duplicate_salt"] == [{"salt_key": "paracetamol:650mg",
                                       "medicine_ids": [MID, SIBLING_ID]}]
    assert body["rx_required"] == [RX_ID]
    assert client.post("/v1/basket/check",
                       json={"medicine_ids": ["00000000-0000-4000-8000-000000000000"]}).status_code == 404


def test_info_cache_expires_and_is_bounded(monkeypatch):
    api_main.info_cache.clear()
    api_main.cache_set("a", {"uses": ["demo"]})
    assert api_main.cache_get("a") == {"uses": ["demo"]}
    monkeypatch.setattr(api_main, "INFO_TTL_SECONDS", -1)
    assert api_main.cache_get("a") is None

    api_main.info_cache.clear()
    monkeypatch.setattr(api_main, "INFO_CACHE_MAX", 2)
    for key in ("a", "b", "c"):
        api_main.cache_set(key, key)
        time.sleep(0.001)  # make eviction order deterministic
    assert set(api_main.info_cache) == {"b", "c"}


class FakeOpenAIClient:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = 0
        self.requests = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def post(self, url, *args, **kwargs):
        self.calls += 1
        self.requests.append((url, kwargs))
        return self.responses.pop(0)


def openai_response(status, text=None, retry_after=None):
    payload = ({"output": [{"type": "message", "content": [
        {"type": "output_text", "text": text}]}]} if text is not None else {})
    headers = {"retry-after": retry_after} if retry_after is not None else {}
    return httpx.Response(status, json=payload, headers=headers,
                          request=httpx.Request("POST", "https://example.test"))


def test_openai_retries_transient_failures(monkeypatch):
    client_stub = FakeOpenAIClient([openai_response(429, retry_after="0"),
                                    openai_response(200, json.dumps({"items": []}))])
    monkeypatch.setattr(ai.httpx, "AsyncClient", lambda **kwargs: client_stub)
    monkeypatch.setattr(ai, "settings",
                        lambda: SimpleNamespace(openai_api_key="key", openai_model="model",
                                                openai_base_url="https://api.example.test/v1"))
    content = [{"type": "input_text", "text": "hello"}]
    assert asyncio.run(ai.generate(content, ai.OCR_SCHEMA, "prescription_scan")) == {"items": []}
    assert client_stub.calls == 2
    url, kwargs = client_stub.requests[-1]
    assert url == "https://api.example.test/v1/responses"
    assert kwargs["headers"]["Authorization"] == "Bearer key"
    assert kwargs["json"]["model"] == "model"
    assert kwargs["json"]["input"] == [{"role": "user", "content": content}]
    assert kwargs["json"]["text"]["format"]["type"] == "json_schema"
    assert kwargs["json"]["text"]["format"]["strict"] is True


def test_openai_gives_up_after_bounded_retries(monkeypatch):
    client_stub = FakeOpenAIClient([openai_response(503, retry_after="0")] * ai.MAX_ATTEMPTS)
    monkeypatch.setattr(ai.httpx, "AsyncClient", lambda **kwargs: client_stub)
    monkeypatch.setattr(ai, "settings",
                        lambda: SimpleNamespace(openai_api_key="key", openai_model="model",
                                                openai_base_url="https://api.example.test/v1"))
    with pytest.raises(HTTPException) as error:
        asyncio.run(ai.generate([{"type": "input_text", "text": "hello"}]))
    assert error.value.status_code == 503
    assert client_stub.calls == ai.MAX_ATTEMPTS


def test_scan_prescription_sends_image_as_openai_input_image(monkeypatch):
    captured = {}

    async def fake_generate(content, schema=None, schema_name=None):
        captured.update(content=content, schema=schema, schema_name=schema_name)
        return {"items": [{"name": "aeldolo", "strength": "650 mg", "form": "tablet",
                           "dose": None, "frequency": None, "duration": None}]}

    monkeypatch.setattr(ai, "generate", fake_generate)
    limits.clear()
    response = client.post("/v1/scan/prescription",
                           files={"image": ("rx.png", b"\x89PNG\r\n\x1a\nrest", "image/png")})
    assert response.status_code == 200
    item = response.json()["items"][0]
    assert item["parsed"]["name"] == "aeldolo"
    assert captured["schema"] is ai.OCR_SCHEMA
    assert captured["schema_name"] == "prescription_scan"
    assert captured["content"][1]["type"] == "input_image"
    assert captured["content"][1]["image_url"].startswith("data:image/png;base64,")


def _stub_generate(monkeypatch, items):
    async def fake_generate(content, schema=None, schema_name=None):
        return {"items": items}
    monkeypatch.setattr(ai, "generate", fake_generate)


def test_scan_with_stock_attaches_store_offers(monkeypatch):
    _stub_generate(monkeypatch, [{"name": "aeldolo 650mg tablet", "strength": None,
                                  "form": None, "dose": None, "frequency": None, "duration": None}])
    limits.clear()
    response = client.post("/v1/scan/prescription/stock?lat=26.85&lng=80.95&radius_km=10",
                           files={"image": ("rx.png", b"\x89PNG\r\n\x1a\nrest", "image/png")})
    assert response.status_code == 200
    item = response.json()["items"][0]
    assert item["match"]["medicine_id"] == MID
    assert item["needs_review"] is False
    assert item["in_stock"] is True
    assert len(item["offers"]) >= 1
    assert item["candidate_offers"] == []
    prices = [o["price"] for o in item["offers"]]
    assert prices == sorted(prices)
    assert all(o["availability"] in ("in_stock", "low") for o in item["offers"])
    assert all(o["distance_km"] <= 10 for o in item["offers"])


def test_scan_with_stock_unknown_medicine_has_no_offers(monkeypatch):
    _stub_generate(monkeypatch, [{"name": "Nonexistent Drug", "strength": None,
                                  "form": "tablet", "dose": None, "frequency": None, "duration": None}])
    limits.clear()
    response = client.post("/v1/scan/prescription/stock",
                           files={"image": ("rx.png", b"\x89PNG\r\n\x1a\nrest", "image/png")})
    assert response.status_code == 200
    item = response.json()["items"][0]
    assert item["match"]["medicine_id"] is None
    assert item["needs_review"] is True
    assert item["offers"] == []
    assert item["in_stock"] is False


def test_scan_with_stock_ambiguous_keeps_candidate_offers(monkeypatch):
    # Generic "Paracetamol 650 mg tablet" ties two catalog products: nothing is
    # auto-selected, but the best candidate's stock is surfaced for review.
    _stub_generate(monkeypatch, [{"name": "Paracetamol", "strength": "650 mg",
                                  "form": "tablet", "dose": None, "frequency": None, "duration": None}])
    limits.clear()
    response = client.post("/v1/scan/prescription/stock?lat=26.85&lng=80.95&radius_km=10",
                           files={"image": ("rx.png", b"\x89PNG\r\n\x1a\nrest", "image/png")})
    assert response.status_code == 200
    item = response.json()["items"][0]
    assert item["match"]["medicine_id"] is None
    assert item["needs_review"] is True
    assert item["offers"] == []
    assert item["in_stock"] is False
    assert len(item["candidate_offers"]) >= 1


def test_rate_limit_response_carries_request_id():
    limits.clear()
    limits["testclient"].extend([time.monotonic()] * 60)
    try:
        response = client.get("/health")
        assert response.status_code == 429
        assert response.headers["X-Request-ID"]
    finally:
        limits.clear()


def test_success_response_carries_request_id_and_no_store():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.headers["X-Request-ID"]
    assert response.headers["Cache-Control"] == "no-store"


def test_input_validation_and_error_paths():
    # Malformed / out-of-range request bodies are rejected by the contract models.
    assert client.post("/v1/match", json={"texts": []}).status_code == 422
    assert client.post("/v1/match", json={"texts": ["x"*301]}).status_code == 422
    assert client.post("/v1/basket/check", json={"medicine_ids": []}).status_code == 422
    assert client.post("/v1/basket/optimize", json={"items": [], "lat": 0, "lng": 0}).status_code == 422
    assert client.post("/v1/basket/optimize",
                       json={"items": [{"medicine_id": MID, "qty": 1}], "lat": 91, "lng": 0}).status_code == 422
    assert client.post("/v1/basket/optimize",
                       json={"items": [{"medicine_id": "00000000-0000-4000-8000-000000000000", "qty": 1}],
                             "lat": 0, "lng": 0}).status_code == 404
    # Rx-gated AI information and disabled reservations.
    assert client.get(f"/v1/medicines/{RX_ID}/info").status_code == 403
    assert client.get(f"/v1/medicines/{MID}/generic-explainer").status_code == 200

    # Upload guardrails: content type, size, image signature and the image field.
    assert client.post("/v1/scan/prescription", content=b"x",
                       headers={"content-type": "application/json"}).status_code == 415
    assert client.post("/v1/scan/prescription",
                       files={"image": ("x.gif", b"GIF89a", "image/gif")}).status_code == 415
    assert client.post("/v1/scan/prescription",
                       files={"other": ("x.png", b"\x89PNG\r\n\x1a\n", "image/png")}).status_code == 422


def test_partial_plan_lists_missing_items_instead_of_inventing_offers():
    request = Optimize(items=[{"medicine_id": MID, "qty": 1}], lat=0, lng=0, radius_km=1)
    plans = optimize(request, [], repository.catalog())
    partial = next(plan for plan in plans if plan.plan_id == "partial")
    assert [str(mid) for mid in partial.missing] == [MID]
    assert partial.stores == []
    assert partial.total == 0
