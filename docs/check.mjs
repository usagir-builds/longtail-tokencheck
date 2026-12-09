export const thresholds = Object.freeze({
  reserveUsd: 50000,
  ageDays: 7,
  sellShare: 0.65,
});

const day = 86400000;

const addressPattern = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function validAuthority(key) {
  return key === null || (typeof key === "string" && addressPattern.test(key));
}

export function authoritiesFromParsed(info) {
  if (!validAuthority(info?.mintAuthority) || !validAuthority(info?.freezeAuthority)) {
    throw new Error("Invalid mint authorities");
  }
  return { mintAuthority: info.mintAuthority, freezeAuthority: info.freezeAuthority };
}

function base58(bytes) {
  let value = 0n;
  for (const byte of bytes) value = value * 256n + BigInt(byte);
  let encoded = "";
  while (value > 0n) {
    encoded = alphabet[Number(value % 58n)] + encoded;
    value /= 58n;
  }
  const first = bytes.findIndex(byte => byte !== 0);
  return "1".repeat(first < 0 ? bytes.length : first) + encoded;
}

export function parseMintAccount(base64) {
  const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
  if (bytes.length < 82 || bytes[45] !== 1) throw new Error("Invalid mint account");
  const data = new DataView(bytes.buffer);
  function authority(offset) {
    const option = data.getUint32(offset, true);
    if (option === 0) return null;
    if (option !== 1) throw new Error("Invalid authority option");
    return base58(bytes.subarray(offset + 4, offset + 36));
  }
  return { mintAuthority: authority(0), freezeAuthority: authority(46),
    decimals: bytes[44], supply: data.getBigUint64(36, true).toString() };
}

export function withAuthorities(card, auth, capturedAt) {
  if (auth === null) return card;
  return { ...card, mint_authority: auth.mintAuthority, freeze_authority: auth.freezeAuthority,
    authority_captured_at: capturedAt };
}

export function summarize(card) {
  const age = Date.parse(card.captured_at) - Date.parse(card.pool_created_at);
  const total = card.buys + card.sells;
  const sellShare = total ? card.sells / total : null;
  const flags = [];
  if (card.reserve_usd < thresholds.reserveUsd) flags.push("Little money available for trades");
  if (age < thresholds.ageDays * day) flags.push("The pool opened recently");
  if (sellShare !== null && sellShare >= thresholds.sellShare) flags.push("Many more sells than buys");
  if (card.buys > 0 && card.sells === 0) {
    flags.push("Buys recorded with zero sells in 24 hours. Selling may be restricted.");
  }

  const positives = [];
  if (Object.hasOwn(card, "mint_authority") && Object.hasOwn(card, "freeze_authority")) {
    if (card.mint_authority !== null) flags.push("Mint authority is still active. More of this token can be created.");
    if (card.freeze_authority !== null) flags.push("Freeze authority is still active. Token accounts can be frozen.");
    if (card.mint_authority === null && card.freeze_authority === null) {
      positives.push("Mint and freeze authorities are both revoked. No more of this token can be created, and accounts cannot be frozen.");
    }
  }

  let balance = "About as many buys as sells";
  if (sellShare === null) balance = "No trades recorded";
  else if (sellShare >= thresholds.sellShare) balance = "Many more sells than buys";
  else if (sellShare <= 0.35) balance = "Many more buys than sells";
  else if (sellShare > 0.55) balance = "More sells than buys";
  else if (sellShare < 0.45) balance = "More buys than sells";

  const verdict = flags.length ? "Signs to look into"
    : total ? "No warning signs in these checks"
    : "Too little activity to judge trading";
  return { age, sellShare, balance, flags, positives, verdict };
}

function amount(value) {
  if (typeof value === "string"
      && /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?[0-9]+)?$/i.test(value.trim())) {
    return Number(value);
  }
  return value;
}

function validTimestamp(value) {
  if (typeof value !== "string"
      || !/^(?!0000)\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value)) {
    return false;
  }
  const date = value.slice(0, 10);
  const midnight = new Date(date);
  return Number.isFinite(midnight.getTime()) && midnight.toISOString().slice(0, 10) === date;
}

export function validateCard(card) {
  if (["mint_authority", "freeze_authority", "authority_captured_at"].some(key => Object.hasOwn(card, key))
      && !(validAuthority(card.mint_authority) && validAuthority(card.freeze_authority)
        && validTimestamp(card.authority_captured_at))) throw new Error("Incomplete authority data");
  const textFields = ["name", "symbol", "pool_name", "pool_address"];
  const amounts = [card.reserve_usd, card.volume_usd];
  const counts = [card.buys, card.sells, card.buys + card.sells];
  const created = typeof card.pool_created_at === "string" ? Date.parse(card.pool_created_at) : NaN;
  const captured = Date.parse(card.captured_at);
  if (!textFields.every(field => typeof card[field] === "string" && card[field].trim())
      || !addressPattern.test(card.pool_address)
      || !amounts.every(value => typeof value === "number" && Number.isFinite(value) && value >= 0)
      || !counts.every(value => Number.isSafeInteger(value) && value >= 0)
      || !Number.isFinite(created) || !Number.isFinite(captured) || created > captured) {
    throw new Error("Incomplete pool data");
  }
  return card;
}

export function fromLive(token, pools, captured_at) {
  if (!validTimestamp(captured_at)) throw new Error("Invalid capture time");
  let top;
  for (const item of pools) {
    const pool = item?.attributes;
    if (!validTimestamp(pool?.pool_created_at)) continue;
    const trades = pool.transactions?.h24;
    let card;
    try {
      card = validateCard({
        name: token.name,
        symbol: token.symbol,
        pool_name: pool?.name,
        pool_address: pool?.address,
        pool_created_at: pool?.pool_created_at,
        reserve_usd: amount(pool?.reserve_in_usd),
        volume_usd: amount(pool?.volume_usd?.h24),
        buys: trades?.buys,
        sells: trades?.sells,
        captured_at,
      });
    } catch {
      continue;
    }
    if (!top || card.volume_usd > top.volume_usd) top = card;
  }
  if (!top) throw new Error("No pool with complete data");
  return top;
}
