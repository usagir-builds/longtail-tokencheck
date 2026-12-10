"""Capture fresh Token Check sample cards from GeckoTerminal's public API."""

from datetime import datetime, timezone
import json
import math
import os
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from urllib.request import Request, urlopen

BASE = "https://api.geckoterminal.com/api/v2/networks/solana/tokens"
OUTPUT = Path(__file__).resolve().parents[1] / "docs" / "snapshots.json"
EXAMPLES = {
    "SOL": "So11111111111111111111111111111111111111112",
    "USDC": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    "BONK": "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
    "JUP": "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
}
ADDRESS = re.compile(r"[1-9A-HJ-NP-Za-km-z]{32,44}")
DECIMAL = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?[0-9]+)?", re.IGNORECASE)

TIMESTAMP = re.compile(
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]"
    r"(?:\.[0-9]{1,3})?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])"
)


def get_json(url):
    request = Request(url, headers={"Accept": "application/json", "User-Agent": "TokenCheck/1.0"})
    with urlopen(request, timeout=15) as response:
        return json.load(response)


def rpc_json(address):
    payload = {"jsonrpc": "2.0", "id": 1, "method": "getAccountInfo",
               "params": [address, {"encoding": "jsonParsed"}]}
    request = Request("https://solana-rpc.publicnode.com", data=json.dumps(payload).encode(),
                      headers={"Content-Type": "application/json"})
    with urlopen(request, timeout=45) as response:
        return json.load(response)


def capture_authorities(address):
    for attempt in range(2):
        try:
            parsed = rpc_json(address)["result"]["value"]["data"]["parsed"]
            if parsed["type"] != "mint":
                raise ValueError("Expected a mint account")
            info = parsed["info"]
            mint, freeze = info["mintAuthority"], info["freezeAuthority"]
            for key in (mint, freeze):
                if key is not None and not (isinstance(key, str) and ADDRESS.fullmatch(key)):
                    raise ValueError("Invalid authority address")
            return {"mint_authority": mint, "freeze_authority": freeze,
                    "authority_captured_at": datetime.now(timezone.utc).isoformat(timespec="milliseconds")}
        except (OSError, ValueError, KeyError, TypeError):
            if attempt:
                raise


def amount(value):
    if type(value) not in (str, int, float):
        raise ValueError("Missing USD amount")
    if isinstance(value, str) and not DECIMAL.fullmatch(value.strip()):
        raise ValueError("Invalid USD amount")
    value = float(value)
    if not math.isfinite(value) or value < 0:
        raise ValueError("Invalid USD amount")
    return value


def parse_time(value):
    if not isinstance(value, str) or not TIMESTAMP.fullmatch(value):
        raise ValueError("Invalid timestamp")
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    return parsed


def card_from_pool(token, pool, captured_at):
    trades = pool["transactions"]["h24"]
    card = {
        "name": token["name"],
        "symbol": token["symbol"],
        "pool_name": pool["name"],
        "pool_address": pool["address"],
        "pool_created_at": pool["pool_created_at"],
        "reserve_usd": amount(pool["reserve_in_usd"]),
        "volume_usd": amount(pool["volume_usd"]["h24"]),
        "buys": trades["buys"],
        "sells": trades["sells"],
        "captured_at": captured_at,
    }
    for key in ("name", "symbol", "pool_name", "pool_address"):
        if not isinstance(card[key], str) or not card[key].strip():
            raise ValueError(f"Missing {key}")
    if not ADDRESS.fullmatch(card["pool_address"]):
        raise ValueError("Invalid pool address")
    for key in ("buys", "sells"):
        count = card[key]
        if type(count) not in (int, float) or not 0 <= count < 2**53 or int(count) != count:
            raise ValueError(f"Invalid {key} count")
        card[key] = int(count)
    if card["buys"] + card["sells"] >= 2**53:
        raise ValueError("Trade counts exceed browser precision")
    if parse_time(card["pool_created_at"]) > parse_time(captured_at):
        raise ValueError("Pool creation is after capture")
    return card


def fetch_card(address):
    path = f"{BASE}/{address}"
    token = get_json(path)["data"]["attributes"]
    pools = get_json(f"{path}/pools?page=1&sort=h24_volume_usd_desc")["data"]
    captured_at = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
    top = None
    for item in pools:
        try:
            card = card_from_pool(token, item["attributes"], captured_at)
        except (KeyError, TypeError, ValueError, OverflowError):
            continue
        key = (card["volume_usd"], card["buys"] + card["sells"], card["reserve_usd"])
        if top is None or key > (top["volume_usd"], top["buys"] + top["sells"], top["reserve_usd"]):
            top = card
    if top is None:
        raise ValueError("No pool with complete data")
    top.update(capture_authorities(address))
    return top


def main():
    snapshots = {}
    for label, address in EXAMPLES.items():
        try:
            snapshots[address] = fetch_card(address)
        except (OSError, ValueError, KeyError, TypeError) as error:
            raise SystemExit(f"Could not capture {label}: {error}. Existing snapshots were kept.")
        print(f"Captured {label}")

    temporary = None
    try:
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=OUTPUT.parent, delete=False) as handle:
            temporary = Path(handle.name)
            json.dump(snapshots, handle, indent=2, ensure_ascii=False, allow_nan=False)
            handle.write("\n")
        os.replace(temporary, OUTPUT)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)

    print("Wrote docs/snapshots.json")


if __name__ == "__main__":
    main()
