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
const colorFor = (name) => COLORS[[...String(name)].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length];

function roleOf(room, user) {
  if (!room || !user) return null;
  if (room.ownerKey === ownerKey(user) ||
      String(room.owner || "").toLowerCase() === user.username.toLowerCase()) return "owner";
  const r = (room.members || {})[user.username.toLowerCase()];
  return ROLES.includes(r) ? r : null;
}
const canEdit = (r) => r === "owner" || r === "editor";
async function loadRoom(env, id) {
  if (!ID_RE.test(id || "")) return null;
  return env.ORDERS.get(`collab:${id}`, "json");
}
async function saveRoom(env, room) {
  room.updatedAt = new Date().toISOString();
  await env.ORDERS.put(`collab:${room.id}`, JSON.stringify(room));
  const names = new Set([String(room.owner || "").toLowerCase(), ...Object.keys(room.members || {})]);
  for (const n of names) if (n) await env.ORDERS.put(`collabuser:${n}:${room.id}`, room.id);
}
function act(room, user, kind, detail) {
  room.activity = room.activity || [];
  room.activity.unshift({ user: user.username, kind, detail: str(detail, 160), at: new Date().toISOString() });
  room.activity = room.activity.slice(0, 100);
}
function presenceList(room) {
  const now = Date.now();
  return Object.values(room.presence || {})
    .filter((p) => now - (p.ts || 0) < PRESENCE_MS)
    .map((p) => ({ username: p.username, page: p.page || 0, sel: p.sel || "",
      cursor: p.cursor || null, color: p.color || colorFor(p.username) }));
}
function roomView(room, user, sinceVersion) {
  const v = { ok: true, id: room.id, name: room.name, owner: room.owner,
    role: roleOf(room, user), members: room.members || {}, version: room.version,
    updatedBy: room.updatedBy, updatedAt: room.updatedAt,
    presence: presenceList(room), activity: (room.activity || []).slice(0, 40) };
  if (sinceVersion == null || room.version > sinceVersion) v.project = room.project;
  return v;
}
const newId = () => "room-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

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
        if (room && roleOf(room, user)) out.push({ id: room.id, name: room.name,
          owner: room.owner, role: roleOf(room, user), version: room.version,
          updatedBy: room.updatedBy, updatedAt: room.updatedAt,
          online: presenceList(room).length });
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return json({ ok: true, rooms: out });
  }
  const room = await loadRoom(env, roomId);
  if (!room) return json({ error: "Room not found" }, 404);
  if (!roleOf(room, user)) return json({ error: "Not a room member" }, 403);
  const since = q.get("sinceVersion");
  return json(roomView(room, user, since == null ? null : Number(since)));
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  const body = await request.json().catch(() => ({}));
  const action = str(body.action, 30);

  if (action === "create") {
    const project = body.project || null;
    if (!project || JSON.stringify(project).length > MAX_PROJECT)
      return json({ error: "Project missing or too large" }, 400);
    const room = { id: newId(), name: str(body.name, 80) || "Nuqta design",
      owner: user.username, ownerKey: ownerKey(user), members: {},
      project, version: 1, updatedBy: user.username,
      presence: {}, activity: [], createdAt: new Date().toISOString() };
    act(room, user, "create", room.name);
    await saveRoom(env, room);
    return json(roomView(room, user, null));
  }

  const room = await loadRoom(env, str(body.roomId, 80));
  if (!room) return json({ error: "Room not found" }, 404);
  const role = roleOf(room, user);
  if (!role) return json({ error: "Not a room member" }, 403);

  if (action === "invite") {
    if (role !== "owner") return json({ error: "Owner only" }, 403);
    const name = str(body.username, 40).trim();
    const r = ROLES.includes(body.role) ? body.role : "viewer";
    if (!USER_RE.test(name)) return json({ error: "Invalid Pi username" }, 400);
    if (name.toLowerCase() === user.username.toLowerCase())
      return json({ error: "You are already the owner" }, 400);
    room.members = room.members || {};
    room.members[name.toLowerCase()] = r;
    act(room, user, "invite", `${name} (${r})`);
    await saveRoom(env, room);
    return json(roomView(room, user, room.version));
  }
  if (action === "removeMember") {
    if (role !== "owner") return json({ error: "Owner only" }, 403);
    const name = str(body.username, 40).trim().toLowerCase();
    if (room.members) delete room.members[name];
    if (room.presence) delete room.presence[name];
    act(room, user, "remove", name);
    await saveRoom(env, room);
    return json(roomView(room, user, room.version));
  }
  if (action === "heartbeat") {
    room.presence = room.presence || {};
    const cur = body.cursor && typeof body.cursor === "object"
      ? { x: Math.min(1, Math.max(0, Number(body.cursor.x) || 0)),
          y: Math.min(1, Math.max(0, Number(body.cursor.y) || 0)) } : null;
    room.presence[user.username.toLowerCase()] = {
      username: user.username, page: Math.max(0, Math.min(99, Number(body.page) || 0)),
      sel: str(body.sel, 80), cursor: cur, color: colorFor(user.username), ts: Date.now() };
    await env.ORDERS.put(`collab:${room.id}`, JSON.stringify(room));
    const since = body.sinceVersion == null ? null : Number(body.sinceVersion);
    return json(roomView(room, user, since));
  }
  if (action === "save") {
    if (!canEdit(role)) return json({ error: "Editor role required" }, 403);
    const project = body.project || null;
    if (!project || JSON.stringify(project).length > MAX_PROJECT)
      return json({ error: "Project missing or too large" }, 400);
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
    return json(roomView(room, user, room.version));
  }
  if (action === "comment") {
    if (!(role === "owner" || role === "editor" || role === "commenter"))
      return json({ error: "Commenter role required" }, 403);
    const text = str(body.text, 500).trim();
    if (!text) return json({ error: "Empty comment" }, 400);
    act(room, user, "comment", text);
    await saveRoom(env, room);
    return json(roomView(room, user, room.version));
  }
  if (action === "delete") {
    if (role !== "owner") return json({ error: "Owner only" }, 403);
    const names = new Set([String(room.owner || "").toLowerCase(), ...Object.keys(room.members || {})]);
    for (const n of names) await env.ORDERS.delete(`collabuser:${n}:${room.id}`);
    await env.ORDERS.delete(`collab:${room.id}`);
    return json({ ok: true, deleted: room.id });
  }
  return json({ error: "Unknown action" }, 400);
}
