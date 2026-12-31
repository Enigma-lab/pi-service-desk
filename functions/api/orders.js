// Cloudflare Pages Function: store a paid order in KV binding ORDERS if available.
export async function onRequestPost(context) {
  const { request, env } = context;
  const json = (obj, status = 200) =>
    new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured; order kept on buyer device" }, 501);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  if (!body || !body.code || typeof body.code !== "string") return json({ error: "order code required" }, 400);
  // Store only order fields; never store secrets or credentials.
  const safe = {
    code: body.code, service: body.service || "", name: body.name || "",
    price: body.price || 0, status: body.status || "", date: body.date || "",
    request: String(body.request || "").slice(0, 4000),
    contact: String(body.contact || "").slice(0, 200), delivery: "in-app",
    from: body.from || "", to: body.to || "", paymentId: body.paymentId || "",
  };
  await env.ORDERS.put(`order:${safe.code}`, JSON.stringify(safe));
  return json({ ok: true, code: safe.code });
}
