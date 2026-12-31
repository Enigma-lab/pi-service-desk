// Coupons & campaigns for Nuqta Service Desk. KV binding: ORDERS.
// - GET  ?type=campaigns  public active campaigns the admin marked public.
// - GET  ?type=admin      admin only: every coupon with uses/redemptions.
// - POST validate         signed-in: check a code and reserve a 15-min quote.
// - POST redeem           signed-in: redeem after a verified Pi payment at
//                         the discounted amount (services/templates flow;
//                         marketplace/premium redeem inside their endpoints).
// - POST create/deactivate admin only.
import { json, verifyPiUser, isAdmin } from "./_auth.js";
import {
  COUPON_SCOPES, normalizeCode, round2, quoteCoupon, redeemCoupon,
  expectedPrice, publicCoupon, verifyPiPayment,
} from "./_coupons.js";

const str = (v, n) => String(v == null ? "" : v).slice(0, n).trim();
const now = () => new Date().toISOString();

async function scan(env, prefix, cap = 2000) {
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

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const type = new URL(request.url).searchParams.get("type") || "campaigns";
  if (type === "campaigns") {
    const all = await scan(env, "coupon:");
    const campaigns = all
      .filter((c) => c.publicCampaign && c.active !== false &&
        (!c.expiresAt || new Date(c.expiresAt) > new Date()) &&
        !(c.maxUses > 0 && Number(c.uses || 0) >= c.maxUses))
      .map(publicCoupon)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return json({ ok: true, campaigns });
  }
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  if (type === "admin") {
    if (!isAdmin(env, user)) return json({ error: "Admin only" }, 403);
    const [coupons, redemptions] = await Promise.all([
      scan(env, "coupon:"), scan(env, "couponredeem:")]);
    coupons.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return json({ ok: true, coupons, redemptions: redemptions.slice(0, 200) });
  }
  if (type === "mine") {
    const redemptions = (await scan(env, "couponredeem:"))
      .filter((r) => String(r.username || "").toLowerCase() ===
        user.username.toLowerCase());
    return json({ ok: true, redemptions });
  }
  return json({ error: "unknown type" }, 400);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  const action = str(body && body.action, 40);

  if (action === "validate") {
    const out = await quoteCoupon(env, user, {
      code: body.code, scope: body.scope, amount: Number(body.amount),
    });
    if (out.error) return json({ ok: false, error: out.error }, out.status || 400);
    return json({ ok: true, quote: out.quote, coupon: out.coupon });
  }

  if (action === "redeem") {
    // Generic redemption for services/templates: the Pi payment itself must
    // verify at the discounted amount before the coupon is consumed.
    const amount = round2(body.amount);
    const exp = await expectedPrice(env, user, {
      code: body.code, scope: body.scope, amount, quoteId: body.quoteId,
    });
    if (exp.error) return json({ ok: false, error: exp.error }, exp.status || 400);
    const paymentId = str(body.paymentId, 120);
    const check = await verifyPiPayment(env, paymentId, user.uid, exp.price);
    if (!check.paid) return json({ ok: false, error: "payment not verified" }, 402);
    const out = await redeemCoupon(env, user, {
      code: body.code, scope: body.scope, amount,
      paymentId, quoteId: body.quoteId,
    });
    if (out.error) return json({ ok: false, error: out.error }, out.status || 400);
    return json({ ok: true, price: out.price, code: out.code });
  }

  if (action === "create" || action === "deactivate") {
    if (!isAdmin(env, user)) return json({ error: "Admin only" }, 403);
    const code = normalizeCode(body.code);
    if (code.length < 3) return json({ error: "code must be at least 3 characters" }, 400);
    if (action === "deactivate") {
      const existing = await env.ORDERS.get(`coupon:${code}`, "json");
      if (!existing) return json({ error: "coupon not found" }, 404);
      existing.active = false; existing.updatedAt = now();
      await env.ORDERS.put(`coupon:${code}`, JSON.stringify(existing));
      return json({ ok: true, coupon: publicCoupon(existing) });
    }
    if (await env.ORDERS.get(`coupon:${code}`))
      return json({ error: "coupon code already exists" }, 409);
    const type = body.type === "fixed" ? "fixed" : "percent";
    const value = round2(body.value);
    if (type === "percent" && !(value > 0 && value <= 90))
      return json({ error: "percent value must be 1-90" }, 400);
    if (type === "fixed" && !(value > 0 && value <= 1000))
      return json({ error: "fixed value must be 0-1000 Pi" }, 400);
    const days = Math.max(1, Math.min(365, Math.round(Number(body.days) || 30)));
    const coupon = {
      code, type, value,
      scope: COUPON_SCOPES.includes(body.scope) ? body.scope : "all",
      minAmount: Math.max(0, round2(body.minAmount) || 0),
      maxUses: Math.max(0, Math.min(100000, Math.round(Number(body.maxUses) || 0))),
      uses: 0, active: true,
      publicCampaign: !!body.publicCampaign,
      title: str(body.title, 120),
      createdBy: user.username,
      createdAt: now(), updatedAt: now(),
      expiresAt: new Date(Date.now() + days * 86400000).toISOString(),
    };
    await env.ORDERS.put(`coupon:${code}`, JSON.stringify(coupon));
    return json({ ok: true, coupon: publicCoupon(coupon) });
  }
  return json({ error: "unknown action" }, 400);
}
