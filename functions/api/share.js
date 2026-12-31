// Share links for Nuqta designs: read-only view + Pi-signed comments.
// Security: the raw token is shown once to the owner; KV stores only its
// SHA-256 hash as the key. Links expire (max 90 days) and the owner can
// revoke anytime. Stored data: owner Pi username/uid, design name/project,
// view count, comments (Pi username + text + date). Nothing else.
import { json, verifyPiUser } from "./_auth.js";

const str = (v, n) => String(v == null ? "" : v).slice(0, n);
const ownerKey = (user) => (user.uid ? `uid:${user.uid}` : `user:${user.username.toLowerCase()}`);

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function newToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function loadByToken(env, token) {
  if (!/^[a-f0-9]{64}$/.test(token || "")) return null;
  const hash = await sha256Hex(token);
  const rec = await env.ORDERS.get(`share:${hash}`, "json");
  if (!rec) return null;
  if (rec.expiresAt && Date.now() > Date.parse(rec.expiresAt)) {
    await env.ORDERS.delete(`share:${hash}`);
    await env.ORDERS.delete(`shareowner:${rec.ownerKey}:${rec.id}`);
    return null;
  }
  return { hash, rec };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const token = new URL(request.url).searchParams.get("token") || "";
  if (token) {
    // Public read-only view: possession of the unguessable token is the key.
    const found = await loadByToken(env, token);
    if (!found) return json({ error: "Share link invalid, expired or revoked" }, 404);
    found.rec.views = (found.rec.views || 0) + 1;
    await env.ORDERS.put(`share:${found.hash}`, JSON.stringify(found.rec));
    return json({
      ok: true, name: found.rec.name, owner: found.rec.username,
      project: found.rec.project, views: found.rec.views,
      comments: found.rec.comments || [], expiresAt: found.rec.expiresAt,
    });
  }
  // Owner list (metadata only, never tokens or hashes).
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  const prefix = `shareowner:${ownerKey(user)}:`;
  const out = [];
  let cursor;
  do {
    const page = await env.ORDERS.list({ prefix, cursor, limit: 100 });
    for (const k of page.keys) {
      const hash = await env.ORDERS.get(k.name);
      if (!hash) continue;
      const rec = await env.ORDERS.get(`share:${hash}`, "json");
      if (rec) out.push({
        id: rec.id, name: rec.name, createdAt: rec.createdAt,
        expiresAt: rec.expiresAt, views: rec.views || 0,
        comments: (rec.comments || []).length,
      });
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return json({ ok: true, shares: out.slice(0, 50) });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }

  if (body && body.action === "comment") {
    const user = await verifyPiUser(request);
    if (user.error) return json({ error: user.error }, user.status);
    const found = await loadByToken(env, str(body.token, 80));
    if (!found) return json({ error: "Share link invalid, expired or revoked" }, 404);
    const text = str(body.text, 500).trim();
    if (!text) return json({ error: "comment text required" }, 400);
    found.rec.comments = found.rec.comments || [];
    if (found.rec.comments.length >= 200) return json({ error: "comment limit reached" }, 429);
    found.rec.comments.push({ username: user.username, text, at: new Date().toISOString() });
    await env.ORDERS.put(`share:${found.hash}`, JSON.stringify(found.rec));
    return json({ ok: true, comments: found.rec.comments });
  }

  // Create a share link for the signed-in owner's design.
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  const raw = JSON.stringify((body && body.project) || {});
  if (raw.length > 900000) return json({ error: "project too large; reduce uploaded image size" }, 413);
  if (!body.project || !Array.isArray(body.project.pages)) {
    return json({ error: "valid design project required" }, 400);
  }
  const days = Math.min(90, Math.max(1, parseInt(body.expiresDays, 10) || 30));
  const token = newToken();
  const hash = await sha256Hex(token);
  const id = "sh-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const rec = {
    id, ownerKey: ownerKey(user), username: user.username,
    name: str(body.name, 120) || "Nuqta design", project: body.project,
    views: 0, comments: [], createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + days * 86400000).toISOString(),
  };
  await env.ORDERS.put(`share:${hash}`, JSON.stringify(rec));
  await env.ORDERS.put(`shareowner:${rec.ownerKey}:${id}`, hash);
  return json({ ok: true, id, token, expiresAt: rec.expiresAt });
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!/^sh-[A-Za-z0-9-]{4,40}$/.test(id)) return json({ error: "valid share id required" }, 400);
  const indexKey = `shareowner:${ownerKey(user)}:${id}`;
  const hash = await env.ORDERS.get(indexKey);
  if (!hash) return json({ error: "share not found" }, 404);
  await env.ORDERS.delete(`share:${hash}`);
  await env.ORDERS.delete(indexKey);
  return json({ ok: true });
}
