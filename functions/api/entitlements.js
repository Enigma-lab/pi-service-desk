// Premium entitlement for Nuqta Design Studio, stored in KV binding ORDERS.
// Identity is verified server-side with Pi; premium is granted only after the
// Pi payment itself is verified server-side as completed for 15 Pi.
// GET returns the caller's entitlement (restore on sign-in).
import { json, verifyPiUser, readJson } from "./_auth.js";
import { expectedPrice, redeemCoupon, verifyPiPayment, claimPayment, releasePaymentClaim } from "./_coupons.js";

const PRODUCT = "editor-premium";
const PRICE = 15;
const str = (v, n) => String(v == null ? "" : v).slice(0, n).trim();

function ownerKey(user) {
  return user.uid ? `uid:${user.uid}` : `user:${user.username.toLowerCase()}`;
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  const rec = await env.ORDERS.get(`entitlement:${ownerKey(user)}:${PRODUCT}`, "json");
  const sub = await env.ORDERS.get(`subscription:${user.username.toLowerCase()}`, "json");
  const subActive = !!(sub && new Date(sub.expiresAt) > new Date());
  return json({ ok: true, premium: !!((rec && (rec.premium || (rec.adPremiumUntil && new Date(rec.adPremiumUntil) > new Date()))) || subActive),
    product: PRODUCT, subscription: subActive ? sub : null });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  const parsed = await readJson(request, 16384);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const body = parsed.body;
  if (str(body && body.product, 60) !== PRODUCT)
    return json({ error: "unknown product" }, 400);
  const paymentId = str(body.paymentId, 120);
  if (!paymentId) return json({ ok: false, premium: false, error: "paymentId required" }, 400);
  const key = `entitlement:${ownerKey(user)}:${PRODUCT}`;
  const existing = await env.ORDERS.get(key, "json");
  // Idempotent retry of the payment that already granted premium.
  if (existing && existing.premium && existing.paymentId === paymentId)
    return json({ ok: true, premium: true, product: PRODUCT });
  const exp = await expectedPrice(env, user, { code: body.couponCode,
    scope: "premium", amount: PRICE, quoteId: body.couponQuoteId, paymentId });
  if (exp.error) return json({ ok: false, premium: false, error: exp.error }, exp.status || 400);
  const check = await verifyPiPayment(env, paymentId, user.uid, exp.price);
  if (!check.paid)
    return json({ ok: false, premium: false, error: "payment not verified" }, 402);
  // Claim bound to this user+product: previously this endpoint never
  // recorded payment use, so one 15 Pi payment could also buy a 15 Pi
  // marketplace listing (and vice versa).
  const claim = await claimPayment(env, paymentId,
    { type: "entitlement", username: user.username.toLowerCase(), target: PRODUCT });
  if (claim.error) return json({ ok: false, premium: false, error: claim.error }, claim.status || 409);
  if (exp.coupon) {
    const red = await redeemCoupon(env, user, { code: body.couponCode,
      scope: "premium", amount: PRICE, paymentId, quoteId: body.couponQuoteId });
    if (red.error) {
      if (!claim.resumed) await releasePaymentClaim(env, paymentId, claim.claim);
      return json({ ok: false, premium: false, error: red.error }, red.status || 400);
    }
  }
  const record = {
    ...(existing || {}), // preserve adPremiumUntil etc.
    product: PRODUCT,
    premium: true,
    username: user.username,
    paymentId,
    txid: check.txid,
    price: exp.price, listPrice: PRICE,
    couponCode: exp.coupon ? exp.coupon.code : "",
    grantedAt: new Date().toISOString(),
  };
  await env.ORDERS.put(key, JSON.stringify(record));
  return json({ ok: true, premium: true, product: PRODUCT });
}
