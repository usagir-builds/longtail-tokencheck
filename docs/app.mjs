import { authoritiesFromParsed, parseMintAccount, withAuthorities, fromLive, summarize, validateCard } from "./check.mjs";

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

async function readAuthorities(address, cancel) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  cancel.addEventListener("abort", abort);
  const timer = setTimeout(abort, 12000);
  async function account(encoding) {
    const response = await fetch("https://solana-rpc.publicnode.com", {
      method: "POST", credentials: "omit", signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getAccountInfo",
        params: [address, { encoding }] }),
    });
    if (!response.ok) throw new Error("Account request failed");
    return (await response.json()).result.value;
  }
  try {
    const value = await account("jsonParsed");
    if (!value) return null;
    if (value.data?.parsed) {
      const { type, info } = value.data.parsed;
      return type === "mint" ? authoritiesFromParsed(info) : null;
    }
    const raw = await account("base64");
    if (!Array.isArray(raw?.data) || raw.data[1] !== "base64") return null;
    const bytes = atob(raw.data[0]);
    const legacy = raw.owner === "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
    const extended = raw.owner === "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
    if (!(legacy || extended) || !(bytes.length === 82 ||
        (extended && bytes.length > 165 && bytes.charCodeAt(165) === 1))) return null;
    return parseMintAccount(raw.data[0]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    cancel.removeEventListener("abort", abort);
  }
}

function render(card, saved, address) {
  const summary = summarize(card);
  setText("token-name", card.name);
  setText("token-symbol", card.symbol);
  setText("source-label", saved ? "Saved data" : "Live data");
  setText("capture", `${saved ? "As of" : "Checked"} ${date.format(new Date(card.captured_at))} UTC`);
  byId("capture").dateTime = card.captured_at;
  byId("saved-note").hidden = !saved;
  setText("verdict", summary.verdict);
  for (const key of ["flags", "positives"]) {
    byId(key).hidden = !summary[key].length;
    byId(key).replaceChildren(...summary[key].map(message => {
      const item = document.createElement("li");
      item.textContent = message;
      return item;
    }));
  }
  const known = Object.hasOwn(card, "mint_authority");
  byId("authority-rows").hidden = !known;
  byId("authority-unknown").hidden = known;
  byId("authority-time").hidden = !(known && saved);
  if (known) {
    for (const key of ["mint", "freeze"]) {
      const value = card[key + "_authority"];
      setText(key + "-authority", value === null ? "Revoked" : "Still active · " + value);
    }
    setText("authority-time", "Authorities checked " + date.format(new Date(card.authority_captured_at)) + " UTC");
  }
  byId("mint-link").href = "https://explorer.solana.com/address/" + address;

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
  const poolRequest = new AbortController();
  request.signal.addEventListener("abort", () => poolRequest.abort(), { once: true });
  const authorities = readAuthorities(address, request.signal);
  const timer = setTimeout(() => poolRequest.abort(), 9000);
  let card;
  let saved = false;
  try {
    const [token, pools] = await Promise.all([
      getJson(`${endpoint}/${address}`, poolRequest.signal),
      getJson(`${endpoint}/${address}/pools?page=1&sort=h24_volume_usd_desc`, poolRequest.signal),
    ]);
    card = fromLive(token.data.attributes, pools.data, new Date().toISOString());
  } catch {
    request.abort();
    saved = true;
    card = (await snapshots)[address];
  } finally {
    clearTimeout(timer);
  }
  if (!saved) card = withAuthorities(card, await authorities, card.captured_at);
  if (active !== request) return;
  setText("status", card ? "" : "We couldn’t check this token right now. Check the address or try again in a moment.");
  if (card) render(card, saved, address);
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
