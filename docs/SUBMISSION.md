# Superteam Earn submission

**Token Check** · Long Tail Consumer Apps with CoinGecko Data

Token Check helps anyone about to swap a Solana token see, in plain language, how much money is in its most traded pool, how long that pool has been open, and how trading looked over the past day. Paste a token address — no wallet, no sign-up — and the card leads with a simple verdict from the pool checks and the on-chain mint and freeze authority checks, then shows the figures behind it. The browser reads the mint account through the keyless public Solana RPC. Pool data comes from CoinGecko's onchain API via GeckoTerminal, called live from the browser. If live data is unavailable, bundled examples are shown with a "Saved data" label and their capture time, never presented as live.

Token Check does not check Token-2022 permanent delegate status, unlocked liquidity, holder concentration, transfer taxes, or honeypot behavior (including whether you can sell). A clean result does not guarantee safety.

## Try it

- Open the [live app](https://usagir-builds.github.io/longtail-tokencheck/) and tap an example or paste a Solana token address.
- Browse the [public repository](https://github.com/usagir-builds/longtail-tokencheck) — the app is the `docs/` folder, served as-is, with setup steps in the README.
- Watch the [captioned demo video](https://www.loom.com/share/a147d3141bb748eba4e4c567c61f92b0) (61 seconds) for the full check flow, the plain-language verdict, the on-chain authority check, what the card does not check, and the data source label on every card. (Also hosted at https://usagir-builds.github.io/longtail-tokencheck/demo.mp4.)
