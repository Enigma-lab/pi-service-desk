// Shared coupon/campaign + Pi payment logic for Nuqta Service Desk.
// Coupons are created by the admin only. A buyer first validates a code,
// which reserves a short-lived quote (15 minutes) so max-uses cannot be
// oversold by parallel checkouts; after the Pi payment completes at the
// discounted amount, the quote is redeemed exactly once per user.
// KV keys:
//   coupon:{CODE}                 coupon definition + uses counter
//   couponquote:{CODE}:{quoteId}  reservation (username/code/scope/amount)
//   couponredeem:{CODE}:{user}    one redemption per user per code
//   couponpayment:{paymentId}     a payment can redeem only one coupon
//   paymentused:{paymentId}       a payment can buy exactly one thing,
//                                 bound to {type, username, target}
// NOTE: Cloudflare KV has no compare-and-swap, so claim+readback below
// narrows but cannot mathematically eliminate cross-colo races. A hard
// guarantee needs a Durable Object / D1 unique constraint on paymentId.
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
  coupon.code = normalizeCode(coupon.code) || normalizeCode(code);
  if (coupon.expiresAt && new Date(coupon.expiresAt) <= new Date())
    return { error: "coupon expired", status: 410 };
  // Reject an unknown scope instead of silently treating it as "all":
  // scope is part of what the discount was granted for.
  if (scope != null && scope !== "" && !COUPON_SCOPES.includes(scope))
    return { error: "unknown coupon scope", status: 400 };
  const wantScope = COUPON_SCOPES.includes(scope) ? scope : "all";
  if (coupon.scope !== "all" && coupon.scope !== wantScope)
    return { error: "coupon does not apply to this purchase", status: 400 };
  const amt = Number(amount) || 0;
  if (!(amt > 0) || !Number.isFinite(amt))
    return { error: "amount required", status: 400 };
  if (coupon.minAmount && amt < Number(coupon.minAmount))
    return { error: `coupon needs a minimum of ${coupon.minAmount} Pi`, status: 400 };
  if (await env.ORDERS.get(`couponredeem:${coupon.code}:${low(user.username)}`))
    return { error: "coupon already used by this account", status: 409 };
  const price = discountedPrice(coupon, amt);
  if (price >= amt) return { error: "coupon gives no discount on this amount", status: 400 };
  return { coupon, price, scope: wantScope, amount: round2(amt) };
}

async function activeReservations(env, code, exceptQuoteId, exceptUsername) {
  // Per-code prefix: scanning every quote in the store both costs a full
  // table read per checkout and silently undercounts past the scan cap.
  const quotes = await scanPrefix(env, `couponquote:${code}:`);
  const t = Date.now();
  return quotes.filter((q) =>
    q.code === code && q.id !== exceptQuoteId &&
    low(q.username) !== low(exceptUsername || "\0") &&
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
  const existing = (await scanPrefix(env, `couponquote:${coupon.code}:`)).find((q) =>
    q.code === coupon.code && low(q.username) === low(user.username) &&
    new Date(q.expiresAt).getTime() > Date.now());
  if (existing) {
    existing.scope = scope; existing.amount = amount; existing.price = price;
    existing.discount = round2(amount - price);
    existing.expiresAt = new Date(Date.now() + QUOTE_TTL_MS).toISOString();
    await env.ORDERS.put(`couponquote:${coupon.code}:${existing.id}`,
      JSON.stringify(existing), { expirationTtl: QUOTE_TTL_MS / 1000 });
    return { ok: true, quote: existing, coupon: publicCoupon(coupon) };
  }
  if (coupon.maxUses > 0) {
    const reserved = await activeReservations(env, coupon.code, "", user.username);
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
  // TTL so expired reservations do not accumulate and poison later scans.
  await env.ORDERS.put(`couponquote:${coupon.code}:${quote.id}`,
    JSON.stringify(quote), { expirationTtl: QUOTE_TTL_MS / 1000 });
  return { ok: true, quote, coupon: publicCoupon(coupon) };
}

export function publicCoupon(c) {
  if (!c) return null;
  const { createdBy, ...rest } = c;
  return rest;
}

// A prior redemption for THIS payment/user/code/amount means the buyer
// already paid the discounted price and a previous completion attempt
// crashed after redeeming. Resuming must not fail with "already used",
// and must not become a reusable discount: callers still verify the
// payment itself and claim it bound to one target (claimPayment).
async function priorRedemption(env, user, { code, amount, paymentId }) {
  const pid = str(paymentId, 120);
  if (!pid) return null;
  const prior = await env.ORDERS.get(`couponpayment:${pid}`, "json");
  if (!prior) return null;
  if (low(prior.username) !== low(user.username)) return null;
  if (prior.code !== normalizeCode(code)) return null;
  if (Math.abs(Number(prior.amount) - round2(amount)) > 1e-9) return null;
  return prior;
}

// Expected payable price when a coupon code is supplied at purchase time.
// Without a code, returns the plain amount. With a code, the quote (if
// given) must match user/code/scope; an expired quote falls back to a
// fresh capacity check so a buyer who already paid is not stranded.
export async function expectedPrice(env, user, { code, scope, amount, quoteId, paymentId }) {
  const amt = round2(amount);
  if (!normalizeCode(code)) return { price: amt, coupon: null, quote: null };
  const chk = await checkCoupon(env, user, { code, scope, amount: amt });
  if (chk.error) {
    const prior = await priorRedemption(env, user, { code, amount: amt, paymentId });
    if (prior) {
      const coupon = await getCoupon(env, code);
      return { price: prior.price, coupon: coupon || { code: prior.code },
               quote: null, alreadyRedeemed: true };
    }
    return chk;
  }
  let quote = null;
  if (quoteId) {
    quote = await env.ORDERS.get(
      `couponquote:${chk.coupon.code}:${str(quoteId, 80)}`, "json");
    // The quote reserves capacity for this user/code/scope; the payable
    // price is always recomputed here from the actual purchase amount, so
    // a code applied before checkout still discounts correctly.
    if (quote && (quote.code !== chk.coupon.code ||
        low(quote.username) !== low(user.username) ||
        quote.scope !== chk.scope))
      return { error: "coupon quote mismatched; validate the code again", status: 409 };
    if (!quote || new Date(quote.expiresAt) <= new Date()) quote = null;
  }
  if (!quote && chk.coupon.maxUses > 0) {
    const reserved = await activeReservations(
      env, chk.coupon.code, "", user.username);
    if (Number(chk.coupon.uses || 0) + reserved >= chk.coupon.maxUses)
      return { error: "coupon fully used", status: 409 };
  }
  return { price: chk.price, coupon: chk.coupon, quote };
}

// Redeem after the Pi payment at the discounted price is verified.
// Claim records are written BEFORE the uses counter is incremented, so a
// crash/retry resumes (counted flag) instead of double-counting or
// letting the same user redeem the code for a second purchase.
export async function redeemCoupon(env, user, { code, scope, amount, paymentId, quoteId }) {
  const pid = str(paymentId, 120);
  const exp = await expectedPrice(env, user, { code, scope, amount, quoteId, paymentId: pid });
  if (exp.error) return exp;
  if (!exp.coupon) return { ok: true, price: exp.price, code: "" };
  const couponCode = normalizeCode(exp.coupon.code) || normalizeCode(code);

  if (pid) {
    const prior = await env.ORDERS.get(`couponpayment:${pid}`, "json");
    if (prior) {
      const same = low(prior.username) === low(user.username) &&
        prior.code === couponCode &&
        Math.abs(Number(prior.amount) - round2(amount)) <= 1e-9;
      if (!same) return { error: "payment already used for a coupon", status: 409 };
      if (prior.counted)
        return { ok: true, alreadyRedeemed: true, price: prior.price, code: prior.code };
      // Claimed by an earlier attempt that crashed before counting:
      // fall through and finish counting exactly once.
      return finishRedemption(env, user, prior, exp);
    }
  }
  const redemption = {
    code: couponCode, username: user.username,
    scope: COUPON_SCOPES.includes(scope) ? scope : "all",
    amount: round2(amount), price: exp.price,
    discount: round2(Number(amount) - exp.price),
    paymentId: pid, redeemedAt: nowIso(), counted: false,
    claim: randId("c"),
  };
  // Claim per-user and per-payment first. Readback catches a parallel
  // redemption of the same code by this user with a different payment
  // (same-colo); the loser must not also get the discount.
  await env.ORDERS.put(
    `couponredeem:${couponCode}:${low(user.username)}`, JSON.stringify(redemption));
  if (pid)
    await env.ORDERS.put(`couponpayment:${pid}`, JSON.stringify(redemption));
  const back = await env.ORDERS.get(
    `couponredeem:${couponCode}:${low(user.username)}`, "json");
  if (back && back.claim !== redemption.claim &&
      !(pid && back.paymentId === pid)) {
    if (pid) await env.ORDERS.delete(`couponpayment:${pid}`);
    return { error: "coupon already used by this account", status: 409 };
  }
  return finishRedemption(env, user, redemption, exp);
}

async function finishRedemption(env, user, redemption, exp) {
  const coupon = await getCoupon(env, redemption.code);
  if (coupon && !redemption.counted) {
    coupon.code = redemption.code;
    coupon.uses = Number(coupon.uses || 0) + 1;
    coupon.updatedAt = nowIso();
    await env.ORDERS.put(`coupon:${coupon.code}`, JSON.stringify(coupon));
  }
  const done = { ...redemption, counted: true };
  await env.ORDERS.put(
    `couponredeem:${redemption.code}:${low(user.username)}`, JSON.stringify(done));
  if (redemption.paymentId)
    await env.ORDERS.put(`couponpayment:${redemption.paymentId}`, JSON.stringify(done));
  if (exp && exp.quote)
    await env.ORDERS.delete(`couponquote:${redemption.code}:${exp.quote.id}`);
  return { ok: true, price: redemption.price, code: redemption.code, redemption: done };
}

// Claim a verified payment for exactly one grant, bound to
// {type, username, target}. A retry of the same grant (same binding)
// resumes instead of failing, so a crash after claiming does not burn a
// paid purchase; any other reuse is a conflict. Legacy records without
// a target are treated as spent (callers check already-granted first).
export async function claimPayment(env, paymentId, binding) {
  const pid = str(paymentId, 120);
  if (!pid) return { error: "paymentId required", status: 400 };
  const key = `paymentused:${pid}`;
  const want = {
    type: str(binding && binding.type, 40),
    username: low(binding && binding.username),
    target: str(binding && binding.target, 160),
  };
  const existing = await env.ORDERS.get(key, "json");
  if (existing) {
    if (existing.type === want.type &&
        low(existing.username) === want.username &&
        str(existing.target, 160) === want.target && want.target)
      return { ok: true, resumed: true, claim: existing.claim || "" };
    return { error: "payment already used", status: 409 };
  }
  const record = { ...want, claim: randId("p"), at: nowIso() };
  await env.ORDERS.put(key, JSON.stringify(record));
  const back = await env.ORDERS.get(key, "json");
  if (back && back.claim !== record.claim) {
    // Lost a parallel claim race for this paymentId.
    if (back.type === want.type && low(back.username) === want.username &&
        str(back.target, 160) === want.target)
      return { ok: true, resumed: true, claim: back.claim };
    return { error: "payment already used", status: 409 };
  }
  return { ok: true, resumed: false, claim: record.claim };
}

// Release a claim we just made when a later step fails before any grant,
// so the buyer can retry with the same (already paid) payment.
export async function releasePaymentClaim(env, paymentId, claim) {
  const pid = str(paymentId, 120);
  if (!pid || !claim) return;
  const key = `paymentused:${pid}`;
  const existing = await env.ORDERS.get(key, "json");
  if (existing && existing.claim === claim) await env.ORDERS.delete(key);
}

// Shared Pi payment verification. Fail closed on every binding:
// identifier, payer uid (both sides must be present), direction
// (user_to_app only -- an app-to-user payout must never count as a
// purchase), network (mainnet unless PI_NETWORK overrides), amount,
// and completed+verified status with a real txid.
export async function verifyPiPayment(env, paymentId, uid, amount) {
  const pid = str(paymentId, 120);
  if (!env.PI_API_KEY || !pid || !uid) return { paid: false };
  const want = Number(amount);
  if (!Number.isFinite(want) || want <= 0) return { paid: false };
  let res;
  try {
    res = await fetch(`https://api.minepi.com/v2/payments/${encodeURIComponent(pid)}`,
      { headers: { Authorization: `Key ${env.PI_API_KEY}` } });
  } catch { return { paid: false }; }
  if (!res.ok) return { paid: false };
  const p = await res.json().catch(() => null);
  if (!p) return { paid: false };
  const st = p.status || {}, tx = p.transaction || {};
  const wantNetwork = str(env.PI_NETWORK, 40) || "Pi Network";
  const paid = !!(
    String(p.identifier || "") === pid &&
    p.user_uid && String(p.user_uid) === String(uid) &&
    p.direction === "user_to_app" &&
    String(p.network || "") === wantNetwork &&
    Math.abs(Number(p.amount) - want) < 1e-6 &&
    st.developer_approved && st.developer_completed &&
    st.transaction_verified && tx.verified && tx.txid &&
    !st.cancelled && !st.user_cancelled
  );
  return { paid, txid: tx.txid || "", amount: Number(p.amount) };
}
