// Shared helpers for Nuqta Service Desk Pages Functions.
// Identity is verified server-side with the Pi Platform API; the client
// username is never trusted. Access tokens are never stored or logged.
export const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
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
  if (!token) return { error: "Pi access token required", status: 401 };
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
  if (!me || !me.username) return { error: "Invalid Pi identity response", status: 502 };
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
