// Cloudflare Pages Function: customer orders backed by KV binding ORDERS.
// POST creates/updates the caller's own order after server-side Pi identity
// verification; "paid" is set only after the Pi payment itself is verified
// server-side as completed. GET returns only the caller's own orders.
import { json, verifyPiUser, readJson, rateLimit, } from "./_auth.js";
import { orderListPrice } from "./_catalog.js";
import { expectedPrice, redeemCoupon, verifyPiPayment, claimPayment as claimPiPayment, releasePaymentClaim } from "./_coupons.js";

const str = (v, n) => String(v == null ? "" : v).slice(0, n);

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  if (!await rateLimit(env, `orders:${user.uid}`, 60)) return json({ error: "Too many requests" }, 429);
  const parsed = await readJson(request, 32768);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const body = parsed.body;
  const code = str(body && body.code, 40);
  if (!/^NSD-[A-Z0-9-]{4,32}$/i.test(code)) return json({ error: "valid order code required" }, 400);

  const existing = await env.ORDERS.get(`order:${code}`, "json");
  if (existing && existing.uid !== user.uid)
    return json({ error: "order code belongs to another customer" }, 409);

  const listPrice = orderListPrice(body);
  if (listPrice == null) return json({ error: "unknown service or invalid options" }, 400);
  const paymentId = str(body.paymentId, 120);
  // Coupon: body.price is the pre-discount amount; the payable amount is
  // computed server-side from the coupon definition, never trusted.
  let price = listPrice, couponCode = "";
  if (paymentId && body.couponCode) {
    const exp = await expectedPrice(env, user, { code: body.couponCode, bundleItems: Array.isArray(body.bundleItems) ? [...new Set(body.bundleItems.map((x)=>str(x,80)))].slice(0,30) : [], quantity: Number(body.quantity||1), rush: body.rush===true, sourceFile: body.sourceFile===true,
      scope: "services", amount: listPrice, quoteId: body.couponQuoteId });
    if (exp.error) return json({ ok: false, error: exp.error }, exp.status || 400);
    price = exp.price; couponCode = exp.coupon ? exp.coupon.code : "";
  }
  const check = paymentId ? await verifyPiPayment(env, paymentId, user.uid, price) : { paid: false };
  if (existing && ["paid","in-progress","delivered","refund-needed"].includes(existing.status)) {
    if (!paymentId || existing.paymentId !== paymentId || existing.service !== str(body.service, 60))
      return json({ error: "paid order cannot be changed" }, 409);
    return json({ ok: true, order: existing });
  }
  if (check.paid) {
    var claim = await claimPiPayment(env, paymentId, { type: "order", username: user.username, target: code });
    if (claim.error) return json({ error: claim.error }, claim.status || 409);
  }
  if (check.paid && couponCode) {
    const red = await redeemCoupon(env, user, { code: couponCode, bundleItems: Array.isArray(body.bundleItems) ? [...new Set(body.bundleItems.map((x)=>str(x,80)))].slice(0,30) : [], quantity: Number(body.quantity||1), rush: body.rush===true, sourceFile: body.sourceFile===true,
      scope: "services", amount: listPrice, paymentId,
      quoteId: body.couponQuoteId });
    if (red.error) { if (claim && !claim.resumed) await releasePaymentClaim(env, paymentId, claim.claim); return json({ ok: false, error: red.error }, red.status || 400); }
  }
  const now = new Date().toISOString();

  const order = {
    code,
    uid: user.uid,
    username: user.username,
    service: str(body.service, 60),
    name: str(body.name, 120),
    amount: price,
    price,
    listPrice,
    couponCode, bundleItems: Array.isArray(body.bundleItems) ? [...new Set(body.bundleItems.map((x)=>str(x,80)))].slice(0,30) : [], quantity: Number(body.quantity||1), rush: body.rush===true, sourceFile: body.sourceFile===true,
    request: str(body.request, 4000),
    contact: str(body.contact, 200),
    from: str(body.from, 10),
    to: str(body.to, 10),
    delivery: "in-app",
    paymentId,
    txid: str(check.txid || "", 160),
    // Honest status: paid only when Pi confirms completion server-side.
    status: existing && ["in-progress", "delivered", "refund-needed"].includes(existing.status)
      ? existing.status
      : (check.paid ? "paid" : (paymentId ? "payment-pending" : "draft")),
    paymentVerified: !!check.paid,
    deliveryText: existing ? str(existing.deliveryText, 20000) : "",
    revisionNote: existing ? str(existing.revisionNote, 2000) : "",
    createdAt: (existing && existing.createdAt) || now,
    date: (existing && existing.date) || now,
    updatedAt: now,
  };
  await env.ORDERS.put(`order:${code}`, JSON.stringify(order));
  if (check.paid && claim && !claim.resumed) {
    const akey = `analytics:${now.slice(0, 10)}:order_paid`;
    await env.ORDERS.put(akey, String((Number(await env.ORDERS.get(akey)) || 0) + 1));
  }
  if (user.uid) await env.ORDERS.put(`user:${user.uid}:${code}`, code);
  await env.ORDERS.put(`username:${user.username.toLowerCase()}:${code}`, code);
  return json({ ok: true, order });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  const codes = new Set();
  const prefixes = [];
  if (user.uid) prefixes.push(`user:${user.uid}:`);
  prefixes.push(`username:${user.username.toLowerCase()}:`);
  for (const prefix of prefixes) {
    let cursor;
    do {
      const page = await env.ORDERS.list({ prefix, cursor, limit: 1000 });
      for (const k of page.keys) codes.add(k.name.slice(prefix.length));
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
  }
  const orders = [];
  for (const code of codes) {
    const o = await env.ORDERS.get(`order:${code}`, "json");
    // Defence in depth: never return another customer's order.
    if (o && ((user.uid && o.uid === user.uid) ||
        String(o.username || "").toLowerCase() === user.username.toLowerCase()))
      orders.push(o);
  }
  orders.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
  return json({ ok: true, username: user.username, orders });
}
