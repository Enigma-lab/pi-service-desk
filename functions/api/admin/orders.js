// Cloudflare Pages Function: seller dashboard API (admin only).
// Identity is verified server-side via Pi /v2/me; admin allowlist comes from
// env ADMIN_PI_USERNAME (comma-separated, default Enigma8686).
// GET lists all orders; POST updates status / delivery text / revision note.
import { json, requireAdmin, listAllOrders, readJson, rateLimit } from "../_auth.js";

const STATUSES = ["paid", "payment-pending", "in-progress", "delivered", "refund-needed", "draft"];
const str = (v, n) => String(v == null ? "" : v).slice(0, n);

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const admin = await requireAdmin(request, env);
  if (admin.error) return json({ error: admin.error }, admin.status);
  const url = new URL(request.url);
  const filter = url.searchParams.get("status") || "";
  let orders = await listAllOrders(env);
  if (filter) orders = orders.filter((o) => o.status === filter);
  return json({ ok: true, admin: admin.username, count: orders.length, orders });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const admin = await requireAdmin(request, env);
  if (admin.error) return json({ error: admin.error }, admin.status);
  if (!await rateLimit(env, `admin-orders:${admin.uid}`, 180)) return json({ error: "Too many requests" }, 429);
  const parsed = await readJson(request, 65536);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const body = parsed.body;
  const code = str(body && body.code, 40);
  if (!code) return json({ error: "order code required" }, 400);
  const order = await env.ORDERS.get(`order:${code}`, "json");
  if (!order) return json({ error: "order not found" }, 404);
  if (body.status != null) {
    if (!STATUSES.includes(body.status)) return json({ error: "invalid status" }, 400);
    if (["paid","in-progress","delivered"].includes(body.status) && !order.paymentVerified)
      return json({ error: "order payment is not verified" }, 409);
    order.status = body.status;
  }
  if (body.deliveryText != null) order.deliveryText = str(body.deliveryText, 20000);
  if (body.revisionNote != null) order.revisionNote = str(body.revisionNote, 2000);
  order.updatedAt = new Date().toISOString();
  order.updatedBy = admin.username;
  await env.ORDERS.put(`order:${code}`, JSON.stringify(order));
  return json({ ok: true, order });
}
