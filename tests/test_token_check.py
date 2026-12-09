import json
import math
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

from scripts import fetch_snapshots

ROOT = Path(__file__).resolve().parents[1]
SNAPSHOTS = json.loads((ROOT / "docs" / "snapshots.json").read_text(encoding="utf-8"))
CARD_FIELDS = {
    "name", "symbol", "pool_name", "pool_address", "pool_created_at",
    "reserve_usd", "volume_usd", "buys", "sells", "captured_at",
    "mint_authority", "freeze_authority", "authority_captured_at",
}


def browser_module(code, payload):
    script = """
        import { readFileSync } from 'node:fs';
        import { authoritiesFromParsed, parseMintAccount, withAuthorities, fromLive, summarize, thresholds, validateCard } from './docs/check.mjs';
        const payload = JSON.parse(readFileSync(0, 'utf8'));
    """ + code
    result = subprocess.run(
        ["node", "--input-type=module", "-e", script], cwd=ROOT,
        input=json.dumps(payload), text=True, capture_output=True, check=True,
    )
    return json.loads(result.stdout)


class SnapshotTests(unittest.TestCase):
    def test_schema(self):
        self.assertEqual(set(SNAPSHOTS), set(fetch_snapshots.EXAMPLES.values()))
        for symbol, address in fetch_snapshots.EXAMPLES.items():
            with self.subTest(symbol=symbol):
                card = SNAPSHOTS[address]
                self.assertEqual(set(card), CARD_FIELDS)
                for key in ("mint_authority", "freeze_authority"):
                    if card[key] is not None:
                        self.assertRegex(card[key], r"^[1-9A-HJ-NP-Za-km-z]{32,44}$")
                self.assertLessEqual(fetch_snapshots.parse_time(card["captured_at"]),
                                     fetch_snapshots.parse_time(card["authority_captured_at"]))
                self.assertEqual(card["symbol"].casefold(), symbol.casefold())
                for field in ("name", "pool_name"):
                    self.assertTrue(card[field].strip())
                self.assertRegex(card["pool_address"], r"^[1-9A-HJ-NP-Za-km-z]{32,44}$")
                self.assertLessEqual(fetch_snapshots.parse_time(card["pool_created_at"]),
                                     fetch_snapshots.parse_time(card["captured_at"]))
                for field in ("reserve_usd", "volume_usd"):
                    self.assertTrue(math.isfinite(card[field]))
                    self.assertGreaterEqual(card[field], 0)
                for field in ("buys", "sells"):
                    self.assertIs(type(card[field]), int)
                    self.assertGreaterEqual(card[field], 0)

    def test_trade_shares_match_counts(self):
        shares = browser_module("""
            console.log(JSON.stringify(payload.map(card => summarize(validateCard(card)).sellShare)));
        """, list(SNAPSHOTS.values()))
        for card, share in zip(SNAPSHOTS.values(), shares):
            total = card["buys"] + card["sells"]
            if total:
                self.assertAlmostEqual(share * total, card["sells"])
                self.assertAlmostEqual((1 - share) * total, card["buys"])
            else:
                self.assertIsNone(share)

    def test_regenerator_selects_highest_volume_valid_pool(self):
        card = next(iter(SNAPSHOTS.values()))
        top = {
            "name": card["pool_name"],
            "address": card["pool_address"],
            "pool_created_at": card["pool_created_at"],
            "volume_usd": {"h24": "100"},
            "transactions": {"h24": {"buys": card["buys"], "sells": card["sells"]}},
            "reserve_in_usd": "1000",
        }
        token = {"name": card["name"], "symbol": card["symbol"]}
        incomplete = {**top, "volume_usd": {"h24": "200"}}
        pools = [
            {"attributes": {**top, "name": "Higher reserve", "reserve_in_usd": "2000",
                            "volume_usd": {"h24": "50"}}},
            {"attributes": {**incomplete, "pool_created_at": None}},
            {"attributes": {**incomplete, "volume_usd": {}}},
            {"attributes": {**incomplete, "transactions": {"h24": {"buys": 1}}}},
            {"attributes": {**incomplete, "reserve_in_usd": None}},
            {"attributes": top},
        ]
        address = next(iter(SNAPSHOTS))
        info = {"mintAuthority": address, "freezeAuthority": None}
        rpc = {"result": {"value": {"data": {"parsed": {"type": "mint", "info": info}}}}}
        with patch.object(fetch_snapshots, "rpc_json", return_value=rpc) as rpc_read, patch.object(fetch_snapshots, "get_json", side_effect=[
            {"data": {"attributes": token}}, {"data": pools}
        ]) as get_json:
            regenerated = fetch_snapshots.fetch_card(address)
        self.assertEqual(
            get_json.call_args.args[0],
            f"{fetch_snapshots.BASE}/{address}/pools?page=1&sort=h24_volume_usd_desc",
        )
        rpc_read.assert_called_once_with(address)
        self.assertEqual(regenerated["mint_authority"], address)
        self.assertIsNone(regenerated["freeze_authority"])
        live = browser_module("""
            const card = fromLive(payload.token, payload.pools, payload.captured_at);
            console.log(JSON.stringify(withAuthorities(card, authoritiesFromParsed(payload.info), payload.time)));
        """, {"token": token, "pools": pools, "captured_at": regenerated["captured_at"],
              "time": regenerated["authority_captured_at"], "info": info})
        self.assertEqual(regenerated, live)
        self.assertEqual(regenerated["pool_name"], top["name"])
        self.assertEqual(regenerated["volume_usd"], 100)
        self.assertEqual(regenerated["reserve_usd"], 1000)


class VerdictTests(unittest.TestCase):
    def test_buys_with_zero_sells_warn(self):
        summaries = browser_module("""
            const pool = {
                captured_at: '2026-12-09T12:00:00Z',
                pool_created_at: '2026-12-01T12:00:00Z',
                reserve_usd: 60000,
            };
            console.log(JSON.stringify(payload.map(([buys, sells]) =>
                summarize({ ...pool, buys, sells }))));
        """, [[1, 0], [500, 0], [500, 1]])
        for summary in summaries[:2]:
            self.assertEqual(summary["flags"], [
                "Buys recorded with zero sells in 24 hours. Selling may be restricted.",
            ])
            self.assertEqual(summary["verdict"], "Signs to look into")
        self.assertEqual(summaries[2]["flags"], [])
        self.assertEqual(summaries[2]["verdict"], "No warning signs in these checks")

    def test_thresholds_edges_flags_and_no_trades(self):
        cases = browser_module("""
            const captured_at = '2026-12-09T12:00:00Z';
            const atAge = days => new Date(Date.parse(captured_at) - days * 86400000).toISOString();
            const baseline = { captured_at, reserve_usd: thresholds.reserveUsd,
                pool_created_at: atAge(thresholds.ageDays), buys: 36, sells: 64 };
            const rows = [
                {}, { reserve_usd: thresholds.reserveUsd - 1 },
                { pool_created_at: new Date(Date.parse(baseline.pool_created_at) + 1).toISOString() },
                { buys: 35, sells: 65 }, { buys: 0, sells: 0 }, { buys: 51, sells: 49 },
                { reserve_usd: 0, pool_created_at: captured_at, buys: 1, sells: 9 },
            ];
            console.log(JSON.stringify({
                thresholds, cases: rows.map(row => summarize({ ...baseline, ...row })),
            }));
        """, None)
        self.assertEqual(cases["thresholds"], {"reserveUsd": 50000, "ageDays": 7, "sellShare": 0.65})
        clean, low, young, sell, idle, balanced, multiple = cases["cases"]
        self.assertEqual(clean["verdict"], "No warning signs in these checks")
        self.assertEqual(low["flags"], ["Little money available for trades"])
        self.assertEqual(young["flags"], ["The pool opened recently"])
        self.assertEqual(sell["flags"], ["Many more sells than buys"])
        self.assertEqual(idle["verdict"], "Too little activity to judge trading")
        self.assertIsNone(idle["sellShare"])
        self.assertEqual(balanced["balance"], "About as many buys as sells")
        self.assertEqual(len(multiple["flags"]), 3)
        self.assertEqual(multiple["verdict"], "Signs to look into")

    def test_authority_verdicts(self):
        cases = browser_module("""
            const card = {captured_at: '2026-12-09T12:00:00Z', pool_created_at: '2026-12-01T00:00:00Z',
                reserve_usd: 60000, buys: 1, sells: 1};
            console.log(JSON.stringify([[payload,null],[null,payload],[null,null],null].map(pair =>
                summarize(withAuthorities(card, pair && {mintAuthority: pair[0], freezeAuthority: pair[1]},
                    card.captured_at)))));
        """, next(iter(SNAPSHOTS)))
        mint, freeze, revoked, unknown = cases
        self.assertEqual(mint["flags"], ["Mint authority is still active. More of this token can be created."])
        self.assertEqual(freeze["flags"], ["Freeze authority is still active. Token accounts can be frozen."])
        for case in (mint, freeze):
            self.assertEqual(case["verdict"], "Signs to look into")
        for case in (revoked, unknown):
            self.assertEqual(case["flags"], [])
            self.assertEqual(case["verdict"], "No warning signs in these checks")
        self.assertEqual(revoked["positives"], ["Mint and freeze authorities are both revoked. "
                         "No more of this token can be created, and accounts cannot be frozen."])
        self.assertEqual(unknown["positives"], [])

    def test_account_formats(self):
        self.assertTrue(browser_module("""
            const {default: assert} = await import('node:assert/strict');
            for (const [mint,freeze,size] of [[1,0,82],[0,0,82],[1,1,82],[0,1,200]]) {
                const bytes = Buffer.alloc(size);
                bytes.writeUInt32LE(mint,0);
                bytes.writeUInt32LE(freeze,46);
                bytes[81] = 1;
                bytes[44] = 9;
                bytes[45] = 1;
                bytes.writeBigUInt64LE(2n**64n-1n,36);
                const expected = {mintAuthority: mint ? '1'.repeat(32) : null,
                    freezeAuthority: freeze ? '1'.repeat(31)+'2' : null};
                assert.deepEqual(authoritiesFromParsed(expected), expected);
                assert.deepEqual(parseMintAccount(bytes.toString('base64')),
                    {...expected, decimals:9, supply:'18446744073709551615'});
                bytes[45] = 0;
                assert.throws(() => parseMintAccount(bytes.toString('base64')));
            }
            for (const bad of [null, {}, {mintAuthority:null}, {mintAuthority:[],freezeAuthority:null},
                {mintAuthority:null,freezeAuthority:'invalid'}]) assert.throws(() => authoritiesFromParsed(bad));
            console.log(true);
        """, None))
