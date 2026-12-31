// Pi ecosystem endpoints: rewarded-ad verification + privacy-minimal
// aggregate analytics. Identity is verified server-side with Pi; rewarded
// ads are granted only after Pi Platform API verification of the adId.
import { json, verifyPiUser, isAdmin, readJson } from "./_auth.js";

const EVENTS = new Set(["app_open", "template_apply", "order_paid", "marketplace_sale"]);
const str = (v, n) => String(v == null ? "" : v).slice(0, n).trim();
const randId = () => (globalThis.crypto && crypto.randomUUID
  ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
  : Math.random().toString(36).slice(2, 14));
// Client-claimable events only. order_paid / marketplace_sale must be
// emitted server-side by the granting endpoint, never trusted from a
// client POST (anyone could inflate revenue analytics with curl).
const CLIENT_EVENTS = new Set(["app_open", "template_apply"]);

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
      if (EVENTS.has(ev)) counts[ev] = (counts[ev] || 0) + v;
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return json({ ok: true, counts });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const parsed = await readJson(request, 16384);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const body = parsed.body;

  if (body.action === "event") {
    // Aggregate only: no username, uid, raw IP, or design content stored.
    if (body.consent !== true) return json({ ok: true, counted: false });
    const ev = str(body.event, 40);
    if (!EVENTS.has(ev)) return json({ error: "unknown event" }, 400);
    if (!CLIENT_EVENTS.has(ev)) return json({ ok: true, counted: false });
    const day = new Date().toISOString().slice(0, 10);
    // One count per network address per event per day, keyed by an HMAC
    // of the address (never the address itself), so a loop cannot
    // inflate counts. Without an address header (local dev) count once.
    const ip = str(request.headers.get("cf-connecting-ip") ||
      (request.headers.get("x-forwarded-for") || "").split(",")[0], 64);
    if (ip && globalThis.crypto && crypto.subtle) {
      const secret = str(env.ANALYTICS_SALT || env.PI_API_KEY, 200) || "nuqta-analytics";
      const keyMaterial = await crypto.subtle.importKey("raw",
        new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      const sig = await crypto.subtle.sign("HMAC", keyMaterial,
        new TextEncoder().encode(`${day}:${ev}:${ip}`));
      const digest = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
      const seenKey = `analyticsseen:${day}:${ev}:${digest.slice(0, 32)}`;
      if (await env.ORDERS.get(seenKey)) return json({ ok: true, counted: false });
      const nonce = randId();
      await env.ORDERS.put(seenKey, nonce, { expirationTtl: 48 * 3600 });
      if (await env.ORDERS.get(seenKey) !== nonce)
        return json({ ok: true, counted: false });
    }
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
    // Claim BEFORE verifying: previously parallel requests with the same
    // adId (e.g. two accounts) both verified and both got premium.
    // The Pi ad DTO carries no user binding, so first claim wins and a
    // granted adId cannot be transferred/replayed afterwards.
    const claim = randId();
    await env.ORDERS.put(usedKey,
      JSON.stringify({ username: user.username, claim, at: new Date().toISOString() }),
      { expirationTtl: 60 * 60 * 24 * 30 });
    const back = await env.ORDERS.get(usedKey, "json").catch(() => null);
    if (!back || back.claim !== claim)
      return json({ ok: true, rewarded: false, error: "ad already redeemed" }, 409);
    const release = async () => {
      const cur = await env.ORDERS.get(usedKey, "json").catch(() => null);
      if (cur && cur.claim === claim) await env.ORDERS.delete(usedKey);
    };
    let res;
    try {
      res = await fetch(
        `https://api.minepi.com/v2/ads_network/status/${encodeURIComponent(adId)}`,
        { headers: { Authorization: `Key ${env.PI_API_KEY}` } });
    } catch {
      await release();
      return json({ ok: true, rewarded: false, error: "Pi ad verification unavailable" }, 502);
    }
    if (!res.ok) {
      await release();
      return json({ ok: true, rewarded: false, error: "ad not verified" });
    }
    const dto = await res.json().catch(() => null);
    const grantedAt = dto && dto.mediator_granted_at
      ? new Date(dto.mediator_granted_at).getTime() : NaN;
    const fresh = Number.isFinite(grantedAt) &&
      Date.now() - grantedAt < 48 * 3600 * 1000 && grantedAt <= Date.now() + 300000;
    if (!dto || String(dto.identifier || "") !== adId ||
        dto.mediator_ack_status !== "granted" || dto.mediator_revoked_at || !fresh) {
      await release();
      return json({ ok: true, rewarded: false, error: "ad not granted" });
    }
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
