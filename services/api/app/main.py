# Owner: Vaidik (P3 / FastAPI routes, observability, rate limiting)
import logging
import asyncio
import time
from collections import defaultdict, deque
from contextlib import asynccontextmanager
from uuid import UUID, uuid4

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from . import ai, matching, repository, tokens
from .config import settings
from .models import (
    Texts, BasketCheck, Optimize, Plans, Match, Scan, ScanItem, ScanStock, ScanStockItem, StockOffer, Strip,
    CheckResult, Info, Explainer, ReservationInput, Reservation,
)
from .optimizer import optimize

DISCLAIMER = "AI-generated educational information, not medical advice. Ask a doctor or pharmacist. No dosage advice."
log = logging.getLogger("sasta.api")
limits = defaultdict(deque)
INFO_TTL_SECONDS = 3600
INFO_CACHE_MAX = 512
info_cache = {}


def cache_get(key):
    entry = info_cache.get(key)
    if not entry:
        return None
    value, stored = entry
    if time.monotonic() - stored > INFO_TTL_SECONDS:
        info_cache.pop(key, None)
        return None
    return value


def cache_set(key, value):
    if key not in info_cache and len(info_cache) >= INFO_CACHE_MAX:
        oldest = min(info_cache, key=lambda item: info_cache[item][1])
        info_cache.pop(oldest, None)
    info_cache[key] = (value, time.monotonic())


@asynccontextmanager
async def lifespan(app):
    settings().validate_runtime()
    async def expiry_worker():
        while True:
            try:
                await run_in_threadpool(repository.query, "select public.expire_reservations()", write=True)
            except HTTPException:
                log.warning('{"event":"reservation_expiry_failed"}')
            await asyncio.sleep(30)
    worker = None
    if settings().enable_reservations:
        worker = asyncio.create_task(expiry_worker())
    try:
        yield
    finally:
        if worker:
            worker.cancel()
            try:
                await worker
            except asyncio.CancelledError:
                pass


app = FastAPI(title="Sasta Dawa Intelligence API", version="1.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=settings().cors_origins.split(","),
                   allow_methods=["GET", "POST"], allow_headers=["Content-Type", "Authorization"])


@app.middleware("http")
async def observe(request: Request, call_next):
    started = time.monotonic()
    request_id = uuid4().hex
    # Trust the connection address, not client-supplied forwarding headers.
    host = request.client.host if request.client else "unknown"
    bucket = limits[host]
    while bucket and bucket[0] < started-60:
        bucket.popleft()
    if len(bucket) >= 60:
        log.info('{"request_id":"%s","method":"%s","status":429,"latency_ms":%.2f}',
                 request_id, request.method, (time.monotonic()-started)*1000)
        return JSONResponse({"detail": "Rate limit exceeded"}, 429,
                            headers={"Retry-After": "60", "X-Request-ID": request_id,
                                     "Cache-Control": "no-store"})
    bucket.append(started)
    if len(limits) > 10000:
        for key in list(limits):
            if not limits[key] or limits[key][-1] < started-60:
                del limits[key]
    try:
        response = await call_next(request)
    except Exception:
        log.exception('{"request_id":"%s","method":"%s","status":500,"latency_ms":%.2f}',
                      request_id, request.method, (time.monotonic()-started)*1000)
        # Never leak internals; still return the correlation ID for support.
        return JSONResponse({"detail": "Internal server error"}, 500,
                            headers={"X-Request-ID": request_id, "Cache-Control": "no-store"})
    response.headers["X-Request-ID"] = request_id
    response.headers["Cache-Control"] = "no-store"
    log.info('{"request_id":"%s","method":"%s","status":%s,"latency_ms":%.2f}',
             request_id, request.method, response.status_code, (time.monotonic()-started)*1000)
    return response


@app.get("/health")
def health():
    return {"status": "ok", "mode": "live"}


@app.post("/v1/match", response_model=list[Match])
def match_texts(body: Texts):
    if any(len(t) > 300 for t in body.texts):
        raise HTTPException(422, "Each medicine text must be at most 300 characters")
    data = repository.catalog()
    return [matching.match(text, data) for text in body.texts]


UPLOAD_SCHEMA = {"requestBody": {"required": True, "content": {"multipart/form-data": {
    "schema": {"type": "object", "properties": {"image": {"type": "string", "format": "binary"}},
               "required": ["image"]}}}}}


async def _scan_items(request: Request):
    """Image -> OCR fields -> catalog match. Shared by the scan routes."""
    parsed = await ai.extract(request)
    data = await run_in_threadpool(repository.catalog)
    items = []
    for item in parsed:
        text = " ".join(t for t in (item.name, item.strength, item.form) if t)
        result = matching.match(text, data)
        items.append(ScanItem(raw_text=text, parsed=item, match=result, needs_review=result.medicine_id is None))
    covered = [i.match.medicine_id for i in items if i.match.medicine_id]
    return items, covered


@app.post("/v1/scan/prescription", response_model=Scan, openapi_extra=UPLOAD_SCHEMA)
async def scan_prescription(request: Request):
    items, covered = await _scan_items(request)
    return Scan(scan_id=uuid4().hex, items=items,
                warnings=["Review every medicine before continuing. A scan is not clinical verification."],
                rx_token=tokens.issue(covered) if covered else None)


@app.post("/v1/scan/prescription/stock", response_model=ScanStock, openapi_extra=UPLOAD_SCHEMA)
async def scan_prescription_stock(request: Request,
                                  lat: float = Query(default=26.8467, ge=-90, le=90),
                                  lng: float = Query(default=80.9462, ge=-180, le=180),
                                  radius_km: float = Query(default=10, gt=0, le=100)):
    """Full pipeline: image -> medicine names -> catalog match -> store stock/offers.

    `offers` are attached only for confidently matched medicines. For
    ambiguous items `offers` stays empty and `candidate_offers` carries the
    best candidate's stock for the review screen; nothing is auto-selected.
    """
    items, covered = await _scan_items(request)
    lookup_ids = list(dict.fromkeys([*covered, *(i.match.candidates[0].medicine_id
                                                  for i in items
                                                  if i.match.medicine_id is None and i.match.candidates
                                                  and i.match.candidates[0].score >= 0.6)]))
    rows = []
    if lookup_ids:
        rows = await run_in_threadpool(repository.candidates, lookup_ids, lat, lng, radius_km)
    offers_by_medicine = defaultdict(list)
    for row in rows:
        offers_by_medicine[str(row["medicine_id"])].append(StockOffer(
            medicine_id=row["medicine_id"], store_id=row["store_id"], price=row["price"],
            mrp=row["mrp"], availability=row["availability"], distance_km=row["distance_km"]))
    for offers in offers_by_medicine.values():
        offers.sort(key=lambda o: o.price)
    stock_items = []
    for item in items:
        confirmed_id = item.match.medicine_id
        offers = offers_by_medicine[str(confirmed_id)] if confirmed_id is not None else []
        candidate_offers = []
        if (confirmed_id is None and item.match.candidates
                and item.match.candidates[0].score >= 0.6):
            candidate_offers = offers_by_medicine[str(item.match.candidates[0].medicine_id)]
        stock_items.append(ScanStockItem(**item.model_dump(), offers=offers,
                                         candidate_offers=candidate_offers, in_stock=bool(offers)))
    return ScanStock(scan_id=uuid4().hex, items=stock_items,
                     warnings=["Review every medicine before continuing. A scan is not clinical verification."],
                     rx_token=tokens.issue(covered) if covered else None)


@app.post("/v1/scan/strip", response_model=Strip, openapi_extra=UPLOAD_SCHEMA)
async def scan_strip(request: Request):
    parsed = await ai.extract(request)
    data = await run_in_threadpool(repository.catalog)
    results = [matching.match(" ".join(t for t in (p.name, p.strength, p.form) if t), data) for p in parsed]
    return Strip(candidates=sorted([c for r in results for c in r.candidates], key=lambda c: -c.score)[:5])


@app.post("/v1/basket/check", response_model=CheckResult)
def basket_check(body: BasketCheck):
    catalog = {str(m["medicine_id"]): m for m in repository.catalog()}
    groups = defaultdict(list)
    rx = []
    for mid in dict.fromkeys(body.medicine_ids):
        medicine = catalog.get(str(mid))
        if not medicine:
            raise HTTPException(404, "Unknown medicine")
        groups[medicine["salt_key"]].append(mid)
        if medicine["rx_required"]:
            rx.append(mid)
    return {"duplicate_salt": [{"salt_key": k, "medicine_ids": v} for k, v in groups.items() if len(v)>1],
            "rx_required": rx}


@app.post("/v1/basket/optimize", response_model=Plans)
def basket_optimize(body: Optimize):
    data = repository.catalog()
    known = {str(m["medicine_id"]) for m in data}
    if any(str(i.medicine_id) not in known for i in body.items):
        raise HTTPException(404, "Unknown medicine")
    rows = repository.candidates([i.medicine_id for i in body.items], body.lat, body.lng, body.radius_km)
    return Plans(plans=optimize(body, rows, data))


@app.get("/v1/medicines/{id}/info", response_model=Info)
async def medicine_info(id: UUID):
    medicine = await run_in_threadpool(repository.medicine, id)
    if medicine["rx_required"]:
        raise HTTPException(403, "AI medicine information is available only for OTC medicines")
    cached = cache_get(str(id)) or await run_in_threadpool(repository.cached_info, id)
    if cached:
        cache_set(str(id), cached)
        return Info(**{k: cached[k] for k in ("uses", "side_effects", "precautions", "source")},
                    generated_at=str(cached["generated_at"]), disclaimer=DISCLAIMER,
                    reviewed=cached.get("reviewed", False))
    generated = await ai.information(medicine)
    generated.update(source=f"AI-generated: {settings().openai_model}", generated_at=repository.now())
    await run_in_threadpool(repository.save_info, id, generated, settings().openai_model)
    cache_set(str(id), generated)
    return Info(**generated, disclaimer=DISCLAIMER)


@app.get("/v1/medicines/{id}/generic-explainer", response_model=Explainer)
def generic_explainer(id: UUID):
    repository.medicine(id)
    return Explainer(why_same=["Alternatives are grouped by normalized salt, strength and dosage form.",
                              "Brand, packaging and inactive ingredients can differ."],
                     ask_your_pharmacist=["Is this formulation suitable for my prescription?",
                                          "Check with a doctor or pharmacist before switching. Never auto-substitute."])


@app.post("/v1/reservations", response_model=Reservation)
def reservations(body: ReservationInput):
    if not settings().enable_reservations:
        raise HTTPException(404, "Reservations are disabled")
    medicine = repository.medicine(body.medicine_id)
    if medicine["rx_required"]:
        tokens.verify(body.rx_token, body.medicine_id)
    return repository.reserve(body)
