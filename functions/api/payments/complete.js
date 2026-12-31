import { json, verifyPiUser, readJson, rateLimit, fetchPiPayment, paymentBelongsTo } from "../_auth.js";
export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.PI_API_KEY) return json({ error: "Payments not configured" }, 501);
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  if (!await rateLimit(env, `pay-complete:${user.uid}`, 60)) return json({ error: "Too many requests" }, 429);
  const parsed = await readJson(request, 4096);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const paymentId = String(parsed.body.paymentId || "");
  const txid = String(parsed.body.txid || "");
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(txid)) return json({ error: "valid txid required" }, 400);
  const payment = await fetchPiPayment(env, paymentId);
  if (!payment) return json({ error: "Payment not found" }, 404);
  if (!paymentBelongsTo(payment, user)) return json({ error: "Payment belongs to another user" }, 403);
  if (payment.direction !== "user_to_app" || String(payment.network || "") !== (env.PI_NETWORK || "Pi Network"))
    return json({ error: "Payment cannot be processed" }, 409);
  const knownTxid = payment.transaction?.txid || "";
  if (knownTxid && knownTxid !== txid) return json({ error: "Transaction mismatch" }, 409);
  if (payment.status?.developer_completed) return json({ ok: true });
  const res = await fetch(`https://api.minepi.com/v2/payments/${encodeURIComponent(paymentId)}/complete`, {
    method: "POST", headers: { Authorization: `Key ${env.PI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ txid }),
  }).catch(() => null);
  if (!res || !res.ok) return json({ error: "Pi complete failed" }, 502);
  return json({ ok: true });
}
