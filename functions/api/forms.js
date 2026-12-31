// Nuqta Design Studio phase 7: forms & surveys builder.
// Owner creates a form (Pi sign-in required); respondents use a share link.
// Raw token shown once; KV stores only its SHA-256 hash. Anonymous answers
// only when the owner enables them; otherwise Pi sign-in is required and the
// verified username is stored with the answer. Spam limits: honeypot,
// minimum fill time, per-IP-hash hourly cap, response cap, size caps.
import { json, verifyPiUser } from "./_auth.js";

const str = (v, n) => String(v == null ? "" : v).slice(0, n);
const ID_RE = /^[A-Za-z0-9-]{4,80}$/;
const FIELD_TYPES = ["text", "choice", "rating", "date"];
const MAX_FIELDS = 30;
const MAX_RESPONSES = 1000;
const RATE_PER_HOUR = 5;
const ownerKey = (u) => (u.uid ? `uid:${u.uid}` : `user:${u.username.toLowerCase()}`);
const MAX_FORMS = 50;
async function readJson(request, limit) {
  const len = Number(request.headers.get("content-length") || 0);
  if (len > limit) return { error: "Request body too large", status: 413 };
  const text = await request.text().catch(() => "");
  if (text.length > limit) return { error: "Request body too large", status: 413 };
  try { return { body: JSON.parse(text || "{}") }; }
  catch { return { error: "Invalid JSON", status: 400 }; }
}
const randHex = (n = 8) => { const b = new Uint8Array(n); crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join(""); };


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
  const rec = await env.ORDERS.get(`form:${hash}`, "json");
  return rec ? { hash, rec } : null;
}
function cleanFields(fields) {
  if (!Array.isArray(fields)) return null;
  const out = [];
  for (const f of fields.slice(0, MAX_FIELDS)) {
    const type = FIELD_TYPES.includes(f && f.type) ? f.type : null;
    const label = str(f && f.label, 160).trim();
    if (!type || !label) return null;
    const options = type === "choice"
      ? (Array.isArray(f.options) ? f.options.map((o) => str(o, 80).trim()).filter(Boolean).slice(0, 12) : [])
      : [];
    if (type === "choice" && options.length < 2) return null;
    out.push({ id: "f" + out.length, label, type, options, required: !!(f && f.required) });
  }
  return out.length ? out : null;
}
function publicForm(rec, forOwner = false) {
  // Token holders don't need the response count; owner/results views do.
  const v = { ok: true, id: rec.id, title: rec.title, description: rec.description,
    fields: rec.fields, allowAnonymous: !!rec.allowAnonymous,
    closed: !!rec.closed, owner: rec.username };
  if (forOwner) v.responses = rec.responseCount || 0;
  return v;
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const q = new URL(request.url).searchParams;
  const token = q.get("token") || "";
  if (token) {
    const found = await loadByToken(env, token);
    if (!found) return json({ error: "Form link invalid" }, 404);
    return json(publicForm(found.rec));
  }
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  const resultsId = q.get("results") || "";
  if (resultsId) {
    if (!ID_RE.test(resultsId)) return json({ error: "Invalid form id" }, 400);
    const idx = await env.ORDERS.get(`formowner:${ownerKey(user)}:${resultsId}`, "json");
    if (!idx) return json({ error: "Form not found" }, 404);
    const rec = await env.ORDERS.get(`form:${idx.hash}`, "json");
    if (!rec) return json({ error: "Form not found" }, 404);
    const responses = []; let cursor;
    const prefix = `formresp:${rec.id}:`;
    do {
      const page = await env.ORDERS.list({ prefix, cursor, limit: 200 });
      for (const k of page.keys) {
        const v = await env.ORDERS.get(k.name, "json");
        if (v) responses.push(v);
        if (responses.length >= MAX_RESPONSES) break;
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor && responses.length < MAX_RESPONSES);
    responses.sort((a, b) => String(a.at).localeCompare(String(b.at)));
    return json({ ok: true, form: publicForm(rec, true), responses });
  }
  // my forms
  const prefix = `formowner:${ownerKey(user)}:`;
  const out = []; let cursor;
  do {
    const page = await env.ORDERS.list({ prefix, cursor, limit: 100 });
    for (const k of page.keys) {
      const idx = await env.ORDERS.get(k.name, "json");
      if (!idx) continue;
      const rec = await env.ORDERS.get(`form:${idx.hash}`, "json");
      if (rec && out.length < MAX_FORMS) out.push({ id: rec.id, title: rec.title, closed: !!rec.closed,
        allowAnonymous: !!rec.allowAnonymous, responses: rec.responseCount || 0,
        createdAt: rec.createdAt });
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor && out.length < MAX_FORMS);
  out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return json({ ok: true, forms: out });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const parsed = await readJson(request, 100000);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const body = parsed.body && typeof parsed.body === "object" ? parsed.body : {};
  const action = str(body.action, 30);

  if (action === "submit") {
    const found = await loadByToken(env, str(body.token, 80));
    if (!found) return json({ error: "Form link invalid" }, 404);
    const rec = found.rec;
    if (rec.closed) return json({ error: "Form is closed" }, 410);
    if (body.hp) return json({ ok: true }); // honeypot: silently drop bots
    const started = Number(body.startedAt) || 0;
    if (!started || started > Date.now() + 300000 || Date.now() - started < 2000)
      return json({ error: "Submitted too fast" }, 429);
    if ((rec.responseCount || 0) >= MAX_RESPONSES)
      return json({ error: "Response limit reached" }, 429);
    let username = "";
    if (!rec.allowAnonymous) {
      const user = await verifyPiUser(request);
      if (user.error) return json({ error: "Pi sign-in required for this form" }, 401);
      username = user.username;
    } else if (request.headers.get("Authorization")) {
      const user = await verifyPiUser(request);
      if (!user.error) username = user.username;
    }
    // per-IP hourly rate limit (IP stored only as hash)
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const ipHash = (await sha256Hex(ip + ":" + rec.id)).slice(0, 24);
    const hour = new Date().toISOString().slice(0, 13);
    const rateKey = `formrate:${rec.id}:${ipHash}:${hour}`;
    const rate = Number(await env.ORDERS.get(rateKey)) || 0;
    if (rate >= RATE_PER_HOUR) return json({ error: "Too many submissions, try later" }, 429);
    // Count the attempt before validation so invalid-answer probing is capped too.
    await env.ORDERS.put(rateKey, String(rate + 1), { expirationTtl: 3700 });
    const answersIn = body.answers && typeof body.answers === "object" &&
      !Array.isArray(body.answers) ? body.answers : {};
    const answers = {};
    for (const f of rec.fields) {
      let v = answersIn[f.id];
      if (f.type === "rating") {
        v = Number(v);
        if (!Number.isInteger(v) || v < 1 || v > 5) v = "";
      } else if (f.type === "choice") {
        v = str(v, 80);
        if (!f.options.includes(v)) v = "";
      } else if (f.type === "date") {
        const d = str(v, 10);
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
        v = m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 &&
          +m[3] <= new Date(Date.UTC(+m[1], +m[2], 0)).getUTCDate() ? d : "";
      } else v = str(v, 1000).trim();
      if (f.required && (v === "" || v == null))
        return json({ error: "Missing required answer: " + f.label }, 400);
      answers[f.id] = v;
    }
    const resp = { id: "r-" + Date.now().toString(36) + "-" + randHex(8),
      answers, username, anonymous: !username, at: new Date().toISOString() };
    await env.ORDERS.put(`formresp:${rec.id}:${resp.id}`, JSON.stringify(resp));
    rec.responseCount = (rec.responseCount || 0) + 1;
    await env.ORDERS.put(`form:${found.hash}`, JSON.stringify(rec));
    return json({ ok: true, id: resp.id });
  }

  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);

  if (action === "create") {
    const fields = cleanFields(body.fields);
    const title = str(body.title, 120).trim();
    if (!title || !fields) return json({ error: "Title and valid fields required" }, 400);
    let owned = 0, cur;
    do {
      const page = await env.ORDERS.list(
        { prefix: `formowner:${ownerKey(user)}:`, cursor: cur, limit: 100 });
      owned += page.keys.length;
      cur = page.list_complete ? undefined : page.cursor;
    } while (cur && owned < MAX_FORMS);
    if (owned >= MAX_FORMS) return json({ error: "Form limit reached" }, 429);
    const token = newToken();
    const hash = await sha256Hex(token);
    const rec = { id: "form-" + Date.now().toString(36) + "-" + randHex(8),
      title, description: str(body.description, 500).trim(), fields,
      allowAnonymous: !!body.allowAnonymous, closed: false,
      username: user.username, ownerKey: ownerKey(user), responseCount: 0,
      createdAt: new Date().toISOString() };
    await env.ORDERS.put(`form:${hash}`, JSON.stringify(rec));
    await env.ORDERS.put(`formowner:${ownerKey(user)}:${rec.id}`,
      JSON.stringify({ hash, id: rec.id }));
    return json({ ok: true, id: rec.id, token, form: publicForm(rec, true) });
  }
  if (action === "close" || action === "delete") {
    const id = str(body.id, 80);
    if (!ID_RE.test(id)) return json({ error: "Invalid form id" }, 400);
    const idx = await env.ORDERS.get(`formowner:${ownerKey(user)}:${id}`, "json");
    if (!idx) return json({ error: "Form not found" }, 404);
    if (action === "close") {
      const rec = await env.ORDERS.get(`form:${idx.hash}`, "json");
      if (rec) { rec.closed = true; await env.ORDERS.put(`form:${idx.hash}`, JSON.stringify(rec)); }
      return json({ ok: true, closed: id });
    }
    await env.ORDERS.delete(`form:${idx.hash}`);
    await env.ORDERS.delete(`formowner:${ownerKey(user)}:${id}`);
    let cursor; const prefix = `formresp:${id}:`;
    do {
      const page = await env.ORDERS.list({ prefix, cursor, limit: 200 });
      for (const k of page.keys) await env.ORDERS.delete(k.name);
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    return json({ ok: true, deleted: id });
  }
  return json({ error: "Unknown action" }, 400);
}
