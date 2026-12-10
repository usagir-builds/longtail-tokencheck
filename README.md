# Token Check

Token Check gives someone about to swap a Solana token a quick read on how much money is in its trading pool, how long the pool has been open, what trading looked like in the past day, and whether anyone can still mint tokens or freeze token accounts. Paste the token address or tap an example to see the card and the reasons behind its verdict.

## Quick start

From the checkout root, serve the app with Python 3.

```sh
python3 -m http.server 8000 --bind localhost --directory docs
```

Open [localhost:8000](http://localhost:8000), then tap **SOL**, **USDC**, **Bonk**, or **JUP**, or paste a Solana token address. The app needs no build step, framework, wallet, API key, or environment variables. The [comment-only environment example](.env.example) records that setup.

For GitHub Pages, choose **Deploy from a branch** in the repository’s Pages settings and select the published branch and **/docs** folder.

## Screenshots and demo

![Mobile lookup with example tokens](docs/screenshots/start.png)

*Paste an address or tap an example — SOL, USDC, Bonk, or JUP.*

![Live token card with the verdict and its reasons](docs/screenshots/result-card.png)

*A live Bonk card: the verdict first, then the pool and the past day's trading behind it.*

![Saved-data card with its capture time](docs/screenshots/saved-data.png)

*When live data is unavailable, a bundled example is shown with a "Saved data" label and its capture time.*

Demo video (64 seconds, captioned): [watch on Loom](https://www.loom.com/share/437947a1f66a410bbad60c0e251d7e15), [watch it on the live site](https://usagir-builds.github.io/longtail-tokencheck/demo.mp4), or open [docs/demo.mp4](docs/demo.mp4) from a checkout.

- Public repository: https://github.com/usagir-builds/longtail-tokencheck
- Live demo: https://usagir-builds.github.io/longtail-tokencheck/

## Refresh the bundled snapshots

```sh
python3 scripts/fetch_snapshots.py
```

The script uses the Python standard library and needs network access. It reads each example’s pool data and mint account. A failed Solana RPC read fails the capture. It retrieves the four example tokens and writes [docs/snapshots.json](docs/snapshots.json) after all four captures succeed. A failed capture leaves the existing file in place. Each entry has its own UTC capture timestamp.

## How CoinGecko API is used

The browser calls the public GeckoTerminal API at `https://api.geckoterminal.com/api/v2`. The token response at `/networks/solana/tokens/{address}` supplies the name and symbol. The app requests the first page of pools with `/networks/solana/tokens/{address}/pools?page=1&sort=h24_volume_usd_desc`, sorted by 24-hour USD volume. It chooses the pool with the highest 24-hour USD volume on that page among pools with complete, valid card data. The card shows that pool’s USD reserve, opening age, 24-hour USD volume, and 24-hour buy and sell counts.

The live card compares that busiest pool with the deepest pool (highest USD reserve) on the same page. Tied volumes are ranked by trade count, then reserve. Tied reserves are ranked by volume. Each pool links to GeckoTerminal and shows its exchange and reported 24-hour buyers and sellers. These are distinct trader counts for each side. The displayed combined total adds both sides, so a trader who bought and sold counts twice — it is not a count of unique people. If one pool leads both measures, the comparison says so instead of repeating its figures.

If the live lookup fails to produce a valid card, a bundled token shows only its single saved example pool, reported pool creation date, and UTC capture time. The trading figures and verdict reflect the capture time. A token without a matching saved card shows an unavailable message.

The reported pool creation date is the creation time reported by the GeckoTerminal indexer and can reflect an index backfill for older pools.

The `scripts/fetch_snapshots.py` script generates `docs/snapshots.json` from the live GeckoTerminal API by selecting a complete pool with the highest 24-hour volume. Each entry has its own UTC capture timestamp. GeckoTerminal reports buys and sells from the queried token’s side of the pool. For the same SOL / USDC pool, buys from SOL’s side are sells from USDC’s side, and vice versa.

Data by CoinGecko API via GeckoTerminal. [CoinGecko API](https://www.coingecko.com/en/api/) · [GeckoTerminal API](https://api.geckoterminal.com/docs/index.html) · [Attribution guide](https://brand.coingecko.com/resources/attribution-guide)

## How Solana is used

The browser reads the pasted mint account directly through PublicNode's free public Solana RPC endpoint at `https://solana-rpc.publicnode.com` without a key. It checks the mint and freeze authorities and links to the mint on Solana Explorer. Refreshed snapshots store both values and label the RPC read time with `authority_captured_at`. The app queries Solana trading pools and uses their on-chain trading activity and balances as the basis for the card. Each card links to the specific Solana pool so the reader can inspect the source. Checking a token requires no wallet connection or transaction.

## Verdict rules

The app checks the following conditions, using unrounded pool figures. The browser runs these rules from [docs/check.mjs](docs/check.mjs).

| Check | Warning condition |
| --- | --- |
| Money in the pool | USD reserve is below $50,000 |
| Live pool comparison | The busiest pool holds less than half the reserve of the deepest pool found. Prices can move sharply, slippage can be high, and heavy trading in a thin pool can indicate wash trading |
| Pool age | The pool opened less than 7 days before the check or saved capture |
| Selling activity | In the preceding 24 hours, sells account for at least 65% of reported trades, or buys are recorded with zero sells |
| Mint authority | The mint authority is still active |
| Freeze authority | The freeze authority is still active |

When both authorities are revoked, the card explains what that means in a positive note. When authority status is unavailable, the card says so and the verdict uses the pool checks alone.

Any warning produces **Signs to look into** and lists each reason. With no warnings and at least one trade, the verdict is **No warning signs in these checks**. With no warnings and zero recorded trades, it reads **Too little activity to judge trading**. The balance line treats a 45–55% sell share as roughly even and uses “many more” when either side reaches 65%. The bar shows each side’s share of the reported trades.

The verdict uses the busiest pool’s figures for reserve, age, and trading activity. Live verdicts also include the comparison warning when it applies. Token Check provides information, not financial advice, and cannot establish whether a token is safe.

Token Check does not check Token-2022 permanent delegate status, unlocked liquidity, holder concentration, transfer taxes, or honeypot behavior (including whether you can sell). A clean result does not guarantee safety.

## Built during the hackathon

Token Check was built for the Long Tail Consumer Apps track as a standalone pre-swap token lookup. The December upgrade adds a direct mint-account read alongside the pool checks. Upgrade 2 adds the live busiest-vs-deepest pool comparison and its warning.

## Verification

Run the offline suite from the checkout root.

```sh
python3 -m unittest discover -s tests
```

The Python tests use the standard library. Node.js runs the same JavaScript module the browser uses for the verdict, trade shares, and live data normalization. Node.js is only needed for those offline tests.

MIT license.
