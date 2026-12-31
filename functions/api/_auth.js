// Shared helpers for Nuqta Service Desk Pages Functions.
// Identity is verified server-side with the Pi Platform API; the client
// username is never trusted. Access tokens are never stored or logged.
export const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" },
  });

export function bearerToken(request) {
  const h = request.headers.get("Authorization") || "";
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : "";
}

// Returns { uid, username } verified by Pi, or null. Throws {status} style
// errors via return value { error, status } for the caller to send.
export async function verifyPiUser(request) {
  const token = bearerToken(request);
  if (!token || token.length > 4096) return { error: "Pi access token required", status: 401 };
  let res;
  try {
    res = await fetch("https://api.minepi.com/v2/me", {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    return { error: "Pi identity verification unavailable", status: 502 };
  }
  if (!res.ok) return { error: "Invalid Pi access token", status: 401 };
  const me = await res.json().catch(() => null);
  if (!me || !me.username || !(me.uid || me.id) || !/^[A-Za-z0-9_.-]{1,64}$/.test(String(me.username))) return { error: "Invalid Pi identity response", status: 502 };
  return { uid: String(me.uid || me.id || ""), username: String(me.username) };
}

export function isAdmin(env, user) {
  const allow = String(env.ADMIN_PI_USERNAME || "Enigma8686")
    .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return !!user && allow.includes(String(user.username || "").toLowerCase());
}

export async function requireAdmin(request, env) {
  const user = await verifyPiUser(request);
  if (user.error) return user;
  if (!isAdmin(env, user)) return { error: "Admin only", status: 403 };
  return user;
}

export async function listAllOrders(env) {
  const out = [];
  let cursor;
  do {
    const page = await env.ORDERS.list({ prefix: "order:", cursor, limit: 1000 });
    for (const k of page.keys) {
      const v = await env.ORDERS.get(k.name, "json");
      if (v) out.push(v);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  out.sort((a, b) => String(b.createdAt || b.date || "").localeCompare(String(a.createdAt || a.date || "")));
  return out;
}

export async function readJson(request, maxBytes = 65536) {
  const len = Number(request.headers.get("Content-Length") || 0);
  if (len > maxBytes) return { error: "Request too large", status: 413 };
  const text = await request.text().catch(() => "");
  if (new TextEncoder().encode(text).length > maxBytes) return { error: "Request too large", status: 413 };
  try { const body = JSON.parse(text || "{}"); return body && typeof body === "object" ? { body } : { error: "Invalid JSON", status: 400 }; }
  catch { return { error: "Invalid JSON", status: 400 }; }
}
// Best-effort KV fixed-window limiter (KV is eventually consistent).
export async function rateLimit(env, key, limit, windowSeconds = 3600) {
  if (!env.ORDERS) return true;
  const bucket = Math.floor(Date.now() / (windowSeconds * 1000));
  const k = `ratelimit:${key}:${bucket}`;
  const cur = Number(await env.ORDERS.get(k).catch(() => 0)) || 0;
  if (cur >= limit) return false;
  await env.ORDERS.put(k, String(cur + 1), { expirationTtl: windowSeconds + 60 }).catch(() => {});
  return true;
}
export async function fetchPiPayment(env, paymentId) {
  if (!env.PI_API_KEY || !/^[A-Za-z0-9_-]{1,160}$/.test(String(paymentId || ""))) return null;
  const res = await fetch(`https://api.minepi.com/v2/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: `Key ${env.PI_API_KEY}` },
  }).catch(() => null);
  if (!res || !res.ok) return null;
  return res.json().catch(() => null);
}
export function paymentBelongsTo(payment, user) {
  return !!payment && !!user?.uid && String(payment.user_uid || "") === String(user.uid);
}
export function paymentCompleted(payment, amount) {
  if (!payment) return false;
  const st = payment.status || {}, tx = payment.transaction || {};
  return !!(st.developer_completed && (st.transaction_verified || tx.verified) &&
    !st.cancelled && !st.user_cancelled &&
    (amount == null || Math.abs(Number(payment.amount) - Number(amount)) < 1e-9));
}
// Claim a completed payment for one purpose; same claim is idempotent.
export async function claimPayment(env, paymentId, claim) {
  if (!env.ORDERS) return { error: "Payment registry unavailable", status: 501 };
  const key = `payment-claim:${paymentId}`;
  const existing = await env.ORDERS.get(key, "json").catch(() => null);
  if (existing) {
    return existing.uid === claim.uid && existing.purpose === claim.purpose && existing.ref === claim.ref
      ? { ok: true, existing: true } : { error: "Payment already used", status: 409 };
  }
  await env.ORDERS.put(key, JSON.stringify({ ...claim, at: new Date().toISOString() }));
  return { ok: true };
}
export function randomToken(bytes = 32) {
  const b = new Uint8Array(bytes); crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}
export async function sha256Hex(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text)));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
