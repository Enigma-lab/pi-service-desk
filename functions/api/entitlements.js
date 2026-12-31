// Premium entitlement for Nuqta Design Studio, stored in KV binding ORDERS.
// Identity is verified server-side with Pi; premium is granted only after the
// Pi payment itself is verified server-side as completed for 15 Pi.
// GET returns the caller's entitlement (restore on sign-in).
import { json, verifyPiUser } from "./_auth.js";
import { expectedPrice, redeemCoupon } from "./_coupons.js";

const PRODUCT = "editor-premium";
const PRICE = 15;
const str = (v, n) => String(v == null ? "" : v).slice(0, n);

function ownerKey(user) {
  return user.uid ? `uid:${user.uid}` : `user:${user.username.toLowerCase()}`;
}

async function verifyPayment(env, paymentId, uid, amount = PRICE) {
  if (!env.PI_API_KEY || !paymentId) return { paid: false };
  let res;
  try {
    res = await fetch(`https://api.minepi.com/v2/payments/${encodeURIComponent(paymentId)}`, {
      headers: { Authorization: `Key ${env.PI_API_KEY}` },
    });
  } catch { return { paid: false }; }
  if (!res.ok) return { paid: false };
  const p = await res.json().catch(() => null);
  if (!p) return { paid: false };
  const st = p.status || {};
  const tx = p.transaction || {};
  const completed = !!(st.developer_completed && (st.transaction_verified || tx.verified));
  const amountOk = Math.abs(Number(p.amount) - Number(amount)) < 1e-9;
  const userOk = !p.user_uid || !uid || String(p.user_uid) === String(uid);
  return {
    paid: completed && amountOk && userOk && !st.cancelled && !st.user_cancelled,
    txid: tx.txid || "",
  };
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
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  if (str(body && body.product, 60) !== PRODUCT)
    return json({ error: "unknown product" }, 400);
  const paymentId = str(body.paymentId, 120);
  const exp = await expectedPrice(env, user, { code: body.couponCode,
    scope: "premium", amount: PRICE, quoteId: body.couponQuoteId });
  if (exp.error) return json({ ok: false, premium: false, error: exp.error }, exp.status || 400);
  const check = await verifyPayment(env, paymentId, user.uid, exp.price);
  if (!check.paid)
    return json({ ok: false, premium: false, error: "payment not verified" }, 402);
  if (exp.coupon) {
    const red = await redeemCoupon(env, user, { code: body.couponCode,
      scope: "premium", amount: PRICE, paymentId, quoteId: body.couponQuoteId });
    if (red.error) return json({ ok: false, premium: false, error: red.error }, red.status || 400);
  }
  const record = {
    product: PRODUCT,
    premium: true,
    username: user.username,
    paymentId,
    txid: str(body.txid || check.txid, 160),
    price: exp.price, listPrice: PRICE,
    couponCode: exp.coupon ? exp.coupon.code : "",
    grantedAt: new Date().toISOString(),
  };
  await env.ORDERS.put(`entitlement:${ownerKey(user)}:${PRODUCT}`, JSON.stringify(record));
  return json({ ok: true, premium: true, product: PRODUCT });
}
