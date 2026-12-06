# Owner: Anjali (P1 / realtime broadcast contract)
"""Pin the public broadcast contract without a database (P1-7).

The ledger emits ``realtime.send`` invalidations on topic ``availability``;
the customer app subscribes to the same topic/events and refetches via
public RPCs. Payloads must carry IDs/timestamps only — never exact stock
quantities, prices, licence/GSTIN, or other private columns. If either
side changes the contract, this test fails until all owners re-agree.
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SEND_RE = re.compile(
    r"jsonb_build_object\((?P<payload>.*?)\)\s*,\s*'(?P<event>\w+)'\s*,\s*'(?P<topic>\w+)'",
    re.DOTALL)
ALLOWED_KEYS = {"store_id", "medicine_id", "updated_at"}
FORBIDDEN = {"qty", "quantity", "price", "selling_price", "purchase_price",
             "licence_no", "gstin", "owner_id", "phone"}


def emitted_broadcasts():
    broadcasts = []
    for path in sorted((ROOT / "db/migrations/ledger").glob("*.sql")):
        for match in SEND_RE.finditer(path.read_text()):
            keys = set(re.findall(r"'(\w+)'\s*,", match.group("payload")))
            broadcasts.append({"file": path.name, "event": match.group("event"),
                               "topic": match.group("topic"), "keys": keys})
    return broadcasts


def test_ledger_broadcasts_only_ids_and_timestamps():
    broadcasts = emitted_broadcasts()
    assert broadcasts, "expected ledger realtime.send broadcasts"
    for broadcast in broadcasts:
        assert broadcast["topic"] == "availability"
        assert broadcast["keys"] <= ALLOWED_KEYS, broadcast
        assert not broadcast["keys"] & FORBIDDEN, broadcast
    assert {b["event"] for b in broadcasts} == {"stock_changed", "deals_changed"}


def test_customer_subscribes_to_the_same_contract():
    page = (ROOT / "apps/customer/app/page.tsx").read_text()
    assert '.channel("availability")' in page
    for event in ("stock_changed", "deals_changed"):
        assert f'{{ event: "{event}" }}' in page
