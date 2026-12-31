// Nuqta Design Studio phase 7: near-real-time collaboration by polling.
// Honest model: NO websocket. Clients heartbeat presence + poll every few
// seconds. Identity verified server-side via Pi; roles owner>editor>
// commenter>viewer enforced here. Saves are version-checked: a stale
// baseVersion returns 409 with the server copy so the client can offer
// keep-mine / take-theirs / merge-pages. Activity feed capped at 100.
import { json, verifyPiUser } from "./_auth.js";

const str = (v, n) => String(v == null ? "" : v).slice(0, n);
const ID_RE = /^[A-Za-z0-9-]{4,80}$/;
const USER_RE = /^[A-Za-z0-9_.-]{2,40}$/;
const ROLES = ["viewer", "commenter", "editor"];
const MAX_PROJECT = 900000;
const PRESENCE_MS = 15000;
const COLORS = ["#0e7c7b", "#ff7a59", "#7c5cff", "#ff5d8f", "#4361ee", "#2a9d8f", "#e76f51", "#9d4edd"];
const ownerKey = (u) => (u.uid ? `uid:${u.uid}` : `user:${u.username.toLowerCase()}`);
const MAX_ROOMS = 50;
const MAX_MEMBERS = 50;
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

// Reject prototype-pollution / event-handler keys and scriptable URLs in
// stored design JSON (rendered later by other users' browsers = stored XSS).
function cleanProject(v, depth = 0, state = { n: 0 }) {
  if (++state.n > 20000 || depth > 24) return undefined;
  if (v === null || typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "string") return v.length > 950000 ? undefined : v;
  if (Array.isArray(v)) {
    if (v.length > 5000) return undefined;
    const o = [];
    for (const x of v) { const c = cleanProject(x, depth + 1, state);
      if (c === undefined) return undefined; o.push(c); }
    return o;
  }
  if (typeof v === "object") {
    const o = {};
    for (const [k, val] of Object.entries(v)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype" ||
          /^on[a-z]+$/i.test(k)) continue;
      if (/^(href|src|url|link)$/i.test(k) && typeof val === "string" &&
          /^\s*(javascript|vbscript|data\s*:\s*text\/html)/i.test(val)) return undefined;
      const c = cleanProject(val, depth + 1, state);
      if (c === undefined) return undefined;
      o[k] = c;
    }
    return o;
  }
  return undefined;
}
function validProject(p) {
  if (!p || typeof p !== "object" || Array.isArray(p) ||
      !Array.isArray(p.pages) || p.pages.length > 200) return null;
  const c = cleanProject(p);
  return c && JSON.stringify(c).length <= 900000 ? c : null;
}
async function countPrefix(env, prefix, cap) {
  let n = 0, cursor;
  do {
    const page = await env.ORDERS.list({ prefix, cursor, limit: 100 });
    n += page.keys.length;
    if (n >= cap) return n;
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return n;
}

const colorFor = (name) => COLORS[[...String(name)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];

function roleOf(room, user) {
  if (!room || !user) return null;
  // Exact ownerKey match; username-only fallback only for legacy records
  // created before a uid was known (never when a uid ownerKey exists).
  const uname = user.username.toLowerCase();
  if (room.ownerKey === ownerKey(user) ||
      (!room.ownerKey && String(room.owner || "").toLowerCase() === uname) ||
      (String(room.ownerKey || "").startsWith("user:") &&
       room.ownerKey === `user:${uname}`)) return "owner";
  const r = (room.members || {})[uname];
  return ROLES.includes(r) ? r : null;
}
const canEdit = (r) => r === "owner" || r === "editor";
async function loadRoom(env, id) {
  if (!ID_RE.test(id || "")) return null;
  return env.ORDERS.get(`collab:${id}`, "json");
}
async function saveRoom(env, room, updateIndexes = false) {
  room.updatedAt = new Date().toISOString();
  await env.ORDERS.put(`collab:${room.id}`, JSON.stringify(room));
  if (!updateIndexes) return; // membership unchanged: skip index write fan-out
  const names = new Set([String(room.owner || "").toLowerCase(), ...Object.keys(room.members || {})]);
  for (const n of names) if (n) await env.ORDERS.put(`collabuser:${n}:${room.id}`, room.id);
}
function act(room, user, kind, detail) {
  room.activity = room.activity || [];
  room.activity.unshift({ user: user.username, kind, detail: str(detail, 160), at: new Date().toISOString() });
  room.activity = room.activity.slice(0, 100);
}
// Presence lives in its own TTL keys: heartbeats must not rewrite the whole
// room (write amplification + resurrecting a just-deleted room / clobbering
// a concurrent save).
async function presenceList(env, room) {
  const now = Date.now();
  const prefix = `collabpresence:${room.id}:`;
  const out = []; let cursor;
  do {
    const page = await env.ORDERS.list({ prefix, cursor, limit: 100 });
    for (const k of page.keys) {
      const p = await env.ORDERS.get(k.name, "json");
      if (p && now - (p.ts || 0) < PRESENCE_MS)
        out.push({ username: p.username, page: p.page || 0, sel: p.sel || "",
          cursor: p.cursor || null, color: p.color || colorFor(p.username) });
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return out;
}
async function roomView(env, room, user, sinceVersion) {
  const v = { ok: true, id: room.id, name: room.name, owner: room.owner,
    role: roleOf(room, user), members: room.members || {}, version: room.version,
    updatedBy: room.updatedBy, updatedAt: room.updatedAt,
    presence: await presenceList(env, room),
    activity: (room.activity || []).slice(0, 40) };
  if (sinceVersion == null || room.version > sinceVersion) v.project = room.project;
  return v;
}
const newId = () => "room-" + Date.now().toString(36) + "-" + randHex(8);

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  const q = new URL(request.url).searchParams;
  const roomId = q.get("roomId") || "";
  if (!roomId) { // my rooms
    const prefix = `collabuser:${user.username.toLowerCase()}:`;
    const out = []; let cursor;
    do {
      const page = await env.ORDERS.list({ prefix, cursor, limit: 100 });
      for (const k of page.keys) {
        const room = await loadRoom(env, k.name.slice(prefix.length));
        if (room && roleOf(room, user) && out.length < MAX_ROOMS)
          out.push({ id: room.id, name: room.name,
          owner: room.owner, role: roleOf(room, user), version: room.version,
          updatedBy: room.updatedBy, updatedAt: room.updatedAt,
          online: (await presenceList(env, room)).length });
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor && out.length < MAX_ROOMS);
    out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return json({ ok: true, rooms: out });
  }
  const room = await loadRoom(env, roomId);
  if (!room) return json({ error: "Room not found" }, 404);
  if (!roleOf(room, user)) return json({ error: "Not a room member" }, 403);
  const since = q.get("sinceVersion");
  return json(await roomView(env, room, user, since == null ? null : Number(since)));
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  const parsed = await readJson(request, 1100000);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const body = parsed.body && typeof parsed.body === "object" ? parsed.body : {};
  const action = str(body.action, 30);

  if (action === "create") {
    const project = validProject(body.project);
    if (!project) return json({ error: "Project missing, invalid or too large" }, 400);
    if (await countPrefix(env, `collabuser:${user.username.toLowerCase()}:`, MAX_ROOMS) >= MAX_ROOMS)
      return json({ error: "Room limit reached" }, 429);
    const room = { id: newId(), name: str(body.name, 80).trim() || "Nuqta design",
      owner: user.username, ownerKey: ownerKey(user), members: {},
      project, version: 1, updatedBy: user.username,
      activity: [], createdAt: new Date().toISOString() };
    act(room, user, "create", room.name);
    await saveRoom(env, room, true);
    return json(await roomView(env, room, user, null));
  }

  const room = await loadRoom(env, str(body.roomId, 80));
  if (!room) return json({ error: "Room not found" }, 404);
  const role = roleOf(room, user);
  if (!role) return json({ error: "Not a room member" }, 403);

  if (action === "invite") {
    if (role !== "owner") return json({ error: "Owner only" }, 403);
    const name = str(body.username, 40).trim().replace(/^@/, "");
    const r = ROLES.includes(body.role) ? body.role : "viewer";
    if (!USER_RE.test(name)) return json({ error: "Invalid Pi username" }, 400);
    if (name.toLowerCase() === user.username.toLowerCase())
      return json({ error: "You are already the owner" }, 400);
    room.members = room.members || {};
    if (Object.keys(room.members).length >= MAX_MEMBERS &&
        !(name.toLowerCase() in room.members))
      return json({ error: "Member limit reached" }, 429);
    room.members[name.toLowerCase()] = r;
    act(room, user, "invite", `${name} (${r})`);
    await saveRoom(env, room, true);
    return json(await roomView(env, room, user, room.version));
  }
  if (action === "removeMember") {
    if (role !== "owner") return json({ error: "Owner only" }, 403);
    const name = str(body.username, 40).trim().replace(/^@/, "").toLowerCase();
    if (room.members) delete room.members[name];
    await env.ORDERS.delete(`collabuser:${name}:${room.id}`);
    await env.ORDERS.delete(`collabpresence:${room.id}:${name}`);
    act(room, user, "remove", name);
    await saveRoom(env, room, true);
    return json(await roomView(env, room, user, room.version));
  }
  if (action === "heartbeat") {
    const cur = body.cursor && typeof body.cursor === "object"
      ? { x: Math.min(1, Math.max(0, Number(body.cursor.x) || 0)),
          y: Math.min(1, Math.max(0, Number(body.cursor.y) || 0)) } : null;
    await env.ORDERS.put(`collabpresence:${room.id}:${user.username.toLowerCase()}`,
      JSON.stringify({ username: user.username,
        page: Math.max(0, Math.min(99, Math.floor(Number(body.page) || 0))),
        sel: str(body.sel, 80), cursor: cur,
        color: colorFor(user.username), ts: Date.now() }),
      { expirationTtl: 60 });
    const since = body.sinceVersion == null ? null : Number(body.sinceVersion);
    return json(await roomView(env, room, user, since));
  }
  if (action === "save") {
    if (!canEdit(role)) return json({ error: "Editor role required" }, 403);
    const project = validProject(body.project);
    if (!project) return json({ error: "Project missing, invalid or too large" }, 400);
    const base = Number(body.baseVersion);
    if (!body.force && base !== room.version) {
      return json({ ok: false, conflict: true, version: room.version,
        updatedBy: room.updatedBy, updatedAt: room.updatedAt, project: room.project }, 409);
    }
    room.project = project;
    room.version += 1;
    room.updatedBy = user.username;
    act(room, user, body.force ? "save-force" : "save", `v${room.version}`);
    await saveRoom(env, room);
    return json(await roomView(env, room, user, room.version));
  }
  if (action === "comment") {
    if (!(role === "owner" || role === "editor" || role === "commenter"))
      return json({ error: "Commenter role required" }, 403);
    const text = str(body.text, 500).trim();
    if (!text) return json({ error: "Empty comment" }, 400);
    const last = (room.activity || []).find(
      (a) => a.kind === "comment" && a.user === user.username);
    if (last && Date.now() - Date.parse(last.at) < 2000)
      return json({ error: "Commenting too fast" }, 429);
    act(room, user, "comment", text);
    await saveRoom(env, room);
    return json(await roomView(env, room, user, room.version));
  }
  if (action === "delete") {
    if (role !== "owner") return json({ error: "Owner only" }, 403);
    const names = new Set([String(room.owner || "").toLowerCase(), ...Object.keys(room.members || {})]);
    for (const n of names) await env.ORDERS.delete(`collabuser:${n}:${room.id}`);
    let cursor; const pp = `collabpresence:${room.id}:`;
    do {
      const page = await env.ORDERS.list({ prefix: pp, cursor, limit: 100 });
      for (const k of page.keys) await env.ORDERS.delete(k.name);
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    await env.ORDERS.delete(`collab:${room.id}`);
    return json({ ok: true, deleted: room.id });
  }
  return json({ error: "Unknown action" }, 400);
}
