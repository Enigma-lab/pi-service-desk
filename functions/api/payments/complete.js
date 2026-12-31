// Cloudflare Pages Function: complete a Pi U2A payment server-side.
// Requires secret env PI_API_KEY (Pi app API key). Never hardcode or log it.
export async function onRequestPost(context) {
  const { request, env } = context;
  const json = (obj, status = 200) =>
    new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json" } });
  if (!env.PI_API_KEY) return json({ error: "PI_API_KEY not configured" }, 501);
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  const paymentId = body && body.paymentId;
  const txid = body && body.txid;
  if (!paymentId || typeof paymentId !== "string") return json({ error: "paymentId required" }, 400);
  if (!txid || typeof txid !== "string") return json({ error: "txid required" }, 400);
  const res = await fetch(`https://api.minepi.com/v2/payments/${encodeURIComponent(paymentId)}/complete`, {
    method: "POST",
    headers: { Authorization: `Key ${env.PI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ txid }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return json({ error: "Pi complete failed", status: res.status, detail: data }, 502);
  return json({ ok: true, payment: data });
}
