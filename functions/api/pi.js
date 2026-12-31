// Pi ecosystem endpoints: rewarded-ad verification + privacy-minimal
// aggregate analytics. Identity is verified server-side with Pi; rewarded
// ads are granted only after Pi Platform API verification of the adId.
import { json, verifyPiUser, isAdmin } from "./_auth.js";

const EVENTS = new Set(["app_open", "template_apply", "order_paid", "marketplace_sale"]);
const str = (v, n) => String(v == null ? "" : v).slice(0, n);

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const url = new URL(request.url);
  if (url.searchParams.get("action") !== "analytics")
    return json({ error: "unknown action" }, 400);
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  if (!isAdmin(env, user)) return json({ error: "Admin only" }, 403);
  const counts = {};
  let cursor;
  do {
    const page = await env.ORDERS.list({ prefix: "analytics:", cursor, limit: 1000 });
    for (const k of page.keys) {
      const v = Number(await env.ORDERS.get(k.name)) || 0;
      const ev = k.name.split(":")[2] || k.name;
      counts[ev] = (counts[ev] || 0) + v;
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return json({ ok: true, counts });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }

  if (body.action === "event") {
    // Aggregate only: no username, uid, IP, or design content is stored.
    if (body.consent !== true) return json({ ok: true, counted: false });
    const ev = str(body.event, 40);
    if (!EVENTS.has(ev)) return json({ error: "unknown event" }, 400);
    const day = new Date().toISOString().slice(0, 10);
    const key = `analytics:${day}:${ev}`;
    const cur = Number(await env.ORDERS.get(key)) || 0;
    await env.ORDERS.put(key, String(cur + 1));
    return json({ ok: true, counted: true });
  }

  if (body.action === "rewarded") {
    const user = await verifyPiUser(request);
    if (user.error) return json({ error: user.error }, user.status);
    const adId = str(body.adId, 160);
    if (!adId || !env.PI_API_KEY)
      return json({ ok: true, rewarded: false, error: "ad verification unavailable" });
    const usedKey = `adused:${adId}`;
    if (await env.ORDERS.get(usedKey))
      return json({ ok: true, rewarded: false, error: "ad already redeemed" }, 409);
    let res;
    try {
      res = await fetch(
        `https://api.minepi.com/v2/ads_network/status/${encodeURIComponent(adId)}`,
        { headers: { Authorization: `Key ${env.PI_API_KEY}` } });
    } catch { return json({ ok: true, rewarded: false, error: "Pi ad verification unavailable" }, 502); }
    if (!res.ok) return json({ ok: true, rewarded: false, error: "ad not verified" });
    const dto = await res.json().catch(() => null);
    if (!dto || dto.mediator_ack_status !== "granted")
      return json({ ok: true, rewarded: false, error: "ad not granted" });
    await env.ORDERS.put(usedKey, user.username, { expirationTtl: 60 * 60 * 24 * 30 });
    const owner = user.uid ? `uid:${user.uid}` : `user:${user.username.toLowerCase()}`;
    const key = `entitlement:${owner}:editor-premium`;
    const rec = (await env.ORDERS.get(key, "json")) || {};
    const until = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    rec.adPremiumUntil = rec.adPremiumUntil && rec.adPremiumUntil > until ? rec.adPremiumUntil : until;
    rec.username = user.username;
    await env.ORDERS.put(key, JSON.stringify(rec));
    return json({ ok: true, rewarded: true, premiumUntil: rec.adPremiumUntil });
  }

  return json({ error: "unknown action" }, 400);
}
