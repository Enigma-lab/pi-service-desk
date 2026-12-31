// Shared coupon/campaign logic for Nuqta Service Desk.
// Coupons are created by the admin only. A buyer first validates a code,
// which reserves a short-lived quote (15 minutes) so max-uses cannot be
// oversold by parallel checkouts; after the Pi payment completes at the
// discounted amount, the quote is redeemed exactly once per user.
// KV keys:
//   coupon:{CODE}                 coupon definition + uses counter
//   couponquote:{quoteId}         reservation (username/code/scope/amount)
//   couponredeem:{CODE}:{user}    one redemption per user per code
//   couponpayment:{paymentId}     a payment can redeem only one coupon
export const COUPON_SCOPES = ["all", "premium", "marketplace", "services"];
export const QUOTE_TTL_MS = 15 * 60 * 1000;
export const MIN_FINAL_PI = 0.1;

const str = (v, n) => String(v == null ? "" : v).slice(0, n).trim();
export const round2 = (n) => Math.round(Number(n) * 100) / 100;
export const normalizeCode = (v) =>
  str(v, 40).toUpperCase().replace(/[^A-Z0-9_-]/g, "");
const low = (v) => str(v, 80).toLowerCase();
const nowIso = () => new Date().toISOString();
const randId = (p) =>
  p + Date.now().toString(36) +
  (globalThis.crypto && crypto.randomUUID
    ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
    : Math.random().toString(36).slice(2, 14));

export function discountedPrice(coupon, amount) {
  const amt = Number(amount) || 0;
  let price = coupon.type === "percent"
    ? amt * (1 - Number(coupon.value) / 100)
    : amt - Number(coupon.value);
  price = round2(price);
  if (price < MIN_FINAL_PI) price = MIN_FINAL_PI;
  if (price > amt) price = round2(amt);
  return price;
}

export async function getCoupon(env, code) {
  const c = normalizeCode(code);
  if (!c) return null;
  return env.ORDERS.get(`coupon:${c}`, "json");
}

async function scanPrefix(env, prefix, cap = 2000) {
  const out = []; let cursor;
  do {
    const page = await env.ORDERS.list({ prefix, cursor, limit: 1000 });
    for (const k of page.keys) {
      const v = await env.ORDERS.get(k.name, "json");
      if (v) out.push(v);
      if (out.length >= cap) return out;
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return out;
}

// Pure eligibility check (no writes). Returns {error,status} or {coupon,price}.
export async function checkCoupon(env, user, { code, scope, amount }) {
  const coupon = await getCoupon(env, code);
  if (!coupon || coupon.active === false)
    return { error: "coupon not found or inactive", status: 404 };
  if (coupon.expiresAt && new Date(coupon.expiresAt) <= new Date())
    return { error: "coupon expired", status: 410 };
  const wantScope = COUPON_SCOPES.includes(scope) ? scope : "all";
  if (coupon.scope !== "all" && coupon.scope !== wantScope)
    return { error: "coupon does not apply to this purchase", status: 400 };
  const amt = Number(amount) || 0;
  if (!(amt > 0)) return { error: "amount required", status: 400 };
  if (coupon.minAmount && amt < Number(coupon.minAmount))
    return { error: `coupon needs a minimum of ${coupon.minAmount} Pi`, status: 400 };
  if (await env.ORDERS.get(`couponredeem:${coupon.code}:${low(user.username)}`))
    return { error: "coupon already used by this account", status: 409 };
  const price = discountedPrice(coupon, amt);
  if (price >= amt) return { error: "coupon gives no discount on this amount", status: 400 };
  return { coupon, price, scope: wantScope, amount: round2(amt) };
}

async function activeReservations(env, code, exceptQuoteId) {
  const quotes = await scanPrefix(env, "couponquote:");
  const t = Date.now();
  return quotes.filter((q) =>
    q.code === code && q.id !== exceptQuoteId &&
    new Date(q.expiresAt).getTime() > t).length;
}

// Validate + reserve a quote. Counts redemptions + live reservations
// against maxUses so parallel checkouts cannot oversell a campaign.
export async function quoteCoupon(env, user, input) {
  const chk = await checkCoupon(env, user, input);
  if (chk.error) return chk;
  const { coupon, price, scope, amount } = chk;
  // Reuse this user's live quote for the code (e.g. applied in the coupon
  // box, then quoted again at checkout) so one checkout never reserves
  // two slots against maxUses.
  const existing = (await scanPrefix(env, "couponquote:")).find((q) =>
    q.code === coupon.code && low(q.username) === low(user.username) &&
    new Date(q.expiresAt).getTime() > Date.now());
  if (existing) {
    existing.scope = scope; existing.amount = amount; existing.price = price;
    existing.discount = round2(amount - price);
    existing.expiresAt = new Date(Date.now() + QUOTE_TTL_MS).toISOString();
    await env.ORDERS.put(`couponquote:${existing.id}`, JSON.stringify(existing));
    return { ok: true, quote: existing, coupon: publicCoupon(coupon) };
  }
  if (coupon.maxUses > 0) {
    const reserved = await activeReservations(env, coupon.code, "");
    if (Number(coupon.uses || 0) + reserved >= coupon.maxUses)
      return { error: "coupon fully used", status: 409 };
  }
  const quote = {
    id: randId("q"), code: coupon.code, username: user.username,
    scope, amount, price,
    discount: round2(amount - price),
    createdAt: nowIso(),
    expiresAt: new Date(Date.now() + QUOTE_TTL_MS).toISOString(),
  };
  await env.ORDERS.put(`couponquote:${quote.id}`, JSON.stringify(quote));
  return { ok: true, quote, coupon: publicCoupon(coupon) };
}

export function publicCoupon(c) {
  if (!c) return null;
  const { createdBy, ...rest } = c;
  return rest;
}

// Expected payable price when a coupon code is supplied at purchase time.
// Without a code, returns the plain amount. With a code, the quote (if
// given) must match user/code/scope/amount and still be live.
export async function expectedPrice(env, user, { code, scope, amount, quoteId }) {
  const amt = round2(amount);
  if (!normalizeCode(code)) return { price: amt, coupon: null, quote: null };
  const chk = await checkCoupon(env, user, { code, scope, amount: amt });
  if (chk.error) return chk;
  let quote = null;
  if (quoteId) {
    quote = await env.ORDERS.get(`couponquote:${str(quoteId, 80)}`, "json");
    // The quote reserves capacity for this user/code/scope; the payable
    // price is always recomputed here from the actual purchase amount, so
    // a code applied before checkout still discounts correctly.
    if (!quote || quote.code !== chk.coupon.code ||
        low(quote.username) !== low(user.username) ||
        quote.scope !== chk.scope ||
        new Date(quote.expiresAt) <= new Date())
      return { error: "coupon quote expired or mismatched; validate the code again", status: 409 };
  } else if (chk.coupon.maxUses > 0) {
    const reserved = await activeReservations(env, chk.coupon.code, "");
    if (Number(chk.coupon.uses || 0) + reserved >= chk.coupon.maxUses)
      return { error: "coupon fully used", status: 409 };
  }
  return { price: chk.price, coupon: chk.coupon, quote };
}

// Redeem after the Pi payment at the discounted price is verified.
// Idempotent per payment: redeeming the same payment twice returns the
// original redemption instead of double-counting.
export async function redeemCoupon(env, user, { code, scope, amount, paymentId, quoteId }) {
  const exp = await expectedPrice(env, user, { code, scope, amount, quoteId });
  if (exp.error) {
    // Already redeemed by this user for this payment: treat as success so
    // purchase completion retries do not fail after payment.
    if (paymentId) {
      const prior = await env.ORDERS.get(`couponpayment:${str(paymentId, 120)}`, "json");
      if (prior && low(prior.username) === low(user.username))
        return { ok: true, alreadyRedeemed: true, price: prior.price, code: prior.code };
    }
    return exp;
  }
  if (!exp.coupon) return { ok: true, price: exp.price, code: "" };
  const pid = str(paymentId, 120);
  if (pid) {
    const prior = await env.ORDERS.get(`couponpayment:${pid}`, "json");
    if (prior) {
      if (low(prior.username) === low(user.username) && prior.code === exp.coupon.code)
        return { ok: true, alreadyRedeemed: true, price: prior.price, code: prior.code };
      return { error: "payment already used for a coupon", status: 409 };
    }
  }
  const coupon = exp.coupon;
  coupon.uses = Number(coupon.uses || 0) + 1;
  coupon.updatedAt = nowIso();
  await env.ORDERS.put(`coupon:${coupon.code}`, JSON.stringify(coupon));
  const redemption = {
    code: coupon.code, username: user.username, scope: scope || "all",
    amount: round2(amount), price: exp.price,
    discount: round2(Number(amount) - exp.price),
    paymentId: pid, redeemedAt: nowIso(),
  };
  await env.ORDERS.put(
    `couponredeem:${coupon.code}:${low(user.username)}`, JSON.stringify(redemption));
  if (pid)
    await env.ORDERS.put(`couponpayment:${pid}`, JSON.stringify(redemption));
  if (exp.quote)
    await env.ORDERS.delete(`couponquote:${exp.quote.id}`);
  return { ok: true, price: exp.price, code: coupon.code, redemption };
}

// Shared Pi payment verification (completed + verified + amount/user match).
export async function verifyPiPayment(env, paymentId, uid, amount) {
  if (!env.PI_API_KEY || !paymentId) return { paid: false };
  let res;
  try {
    res = await fetch(`https://api.minepi.com/v2/payments/${encodeURIComponent(paymentId)}`,
      { headers: { Authorization: `Key ${env.PI_API_KEY}` } });
  } catch { return { paid: false }; }
  if (!res.ok) return { paid: false };
  const p = await res.json().catch(() => null);
  if (!p) return { paid: false };
  const st = p.status || {}, tx = p.transaction || {};
  const completed = !!(st.developer_completed && (st.transaction_verified || tx.verified));
  const amountOk = Math.abs(Number(p.amount) - Number(amount)) < 1e-9;
  const userOk = !p.user_uid || !uid || String(p.user_uid) === String(uid);
  return {
    paid: completed && amountOk && userOk && !st.cancelled && !st.user_cancelled,
    txid: tx.txid || "", amount: Number(p.amount),
  };
}
