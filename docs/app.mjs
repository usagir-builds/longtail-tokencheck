import { fromLive, summarize, validateCard } from "./check.mjs";

const endpoint = "https://api.geckoterminal.com/api/v2/networks/solana/tokens";
const addressPattern = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const byId = id => document.getElementById(id);
const setText = (id, value) => { byId(id).textContent = value; };
const input = byId("address");
const result = byId("result");

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const count = new Intl.NumberFormat("en-US");
const date = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium", timeStyle: "medium", timeZone: "UTC",
});
const openingDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });
const relative = new Intl.RelativeTimeFormat("en", { numeric: "always" });

let active;

async function getJson(url, signal) {
  const response = await fetch(url, { signal, credentials: "omit", cache: "no-store" });
  if (!response.ok) throw new Error("Data request failed");
  return response.json();
}

function ageLabel(age) {
  for (const [unit, duration] of [["day", 86400000], ["hour", 3600000], ["minute", 60000]]) {
    if (age >= duration) return relative.format(-Math.floor(age / duration), unit);
  }
  return "Less than a minute earlier";
}

function render(card, saved) {
  const summary = summarize(card);
  setText("token-name", card.name);
  setText("token-symbol", card.symbol);
  setText("source-label", saved ? "Saved data" : "Live data");
  setText("capture", `${saved ? "As of" : "Checked"} ${date.format(new Date(card.captured_at))} UTC`);
  byId("capture").dateTime = card.captured_at;
  byId("saved-note").hidden = !saved;
  setText("verdict", summary.verdict);
  byId("flags").hidden = summary.flags.length === 0;
  byId("flags").replaceChildren(...summary.flags.map(flag => {
    const item = document.createElement("li");
    item.textContent = flag;
    return item;
  }));

  setText("pool-title", saved ? "Saved example pool" : "Most traded pool found");
  setText("pool-link", card.pool_name);
  byId("pool-link").href = `https://www.geckoterminal.com/solana/pools/${card.pool_address}`;
  setText("reserve", dollars.format(card.reserve_usd));
  setText("age", saved ? openingDate.format(new Date(card.pool_created_at)) : ageLabel(summary.age));
  setText("volume", dollars.format(card.volume_usd));
  setText("buys", count.format(card.buys));
  setText("sells", count.format(card.sells));
  setText("balance", summary.balance);
  byId("trade-bar").hidden = summary.sellShare === null;
  byId("buy-bar").style.width = `${(1 - summary.sellShare) * 100}%`;
  result.hidden = false;
  byId("token-name").focus();
}

async function check() {
  active?.abort();
  active = undefined;
  result.hidden = true;
  const address = input.value.trim();
  if (!addressPattern.test(address)) {
    input.setAttribute("aria-invalid", "true");
    setText("status", "Paste a full Solana token address, or try one of the examples.");
    input.focus();
    return;
  }
  input.removeAttribute("aria-invalid");
  setText("status", "Checking for live trading data…");
  const request = new AbortController();
  active = request;
  const timer = setTimeout(() => request.abort(), 9000);
  let card;
  let saved = false;
  try {
    const [token, pools] = await Promise.all([
      getJson(`${endpoint}/${address}`, request.signal),
      getJson(`${endpoint}/${address}/pools?page=1&sort=h24_volume_usd_desc`, request.signal),
    ]);
    card = fromLive(token.data.attributes, pools.data, new Date().toISOString());
  } catch {
    request.abort();
    saved = true;
    card = (await snapshots)[address];
  } finally {
    clearTimeout(timer);
  }
  if (active !== request) return;
  setText("status", card ? "" : "We couldn’t check this token right now. Check the address or try again in a moment.");
  if (card) render(card, saved);
}

byId("lookup").addEventListener("submit", event => {
  event.preventDefault();
  check();
});

input.addEventListener("input", () => {
  active?.abort();
  active = undefined;
  input.removeAttribute("aria-invalid");
  result.hidden = true;
  setText("status", "");
});

const snapshotRequest = new AbortController();
const snapshotTimer = setTimeout(() => snapshotRequest.abort(), 5000);
const snapshots = getJson("snapshots.json", snapshotRequest.signal).then(data => {
  const entries = Object.create(null);
  for (const [address, card] of Object.entries(data)) {
    if (!addressPattern.test(address)) continue;
    try {
      entries[address] = validateCard(card);
    } catch {
      continue;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = card.symbol;
    button.addEventListener("click", () => {
      input.value = address;
      check();
    });
    byId("examples").append(button);
  }
  return entries;
}).catch(() => Object.create(null)).finally(() => {
  clearTimeout(snapshotTimer);
  byId("examples").hidden = !byId("examples").querySelector("button");
});
