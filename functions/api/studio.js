// Nuqta Design Studio phase 4: asset library, version history, team folders.
// Identity verified server-side via Pi; client username never trusted.
// Assets/versions are own-only. Team roles enforced here: owner > editor >
// commenter > viewer. No real-time collaboration — async shared projects.
import { json, verifyPiUser } from "./_auth.js";

const str = (v, n) => String(v == null ? "" : v).slice(0, n);
const ownerKey = (user) => (user.uid ? `uid:${user.uid}` : `user:${user.username.toLowerCase()}`);
const ID_RE = /^[A-Za-z0-9-]{4,80}$/;
const USER_RE = /^[A-Za-z0-9_.-]{2,40}$/;
const ROLES = ["viewer", "commenter", "editor"];
const IMAGE_MIME = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const FONT_MIME = ["font/woff2", "font/woff", "font/ttf", "font/otf",
  "application/font-woff2", "application/font-woff", "application/x-font-ttf",
  "application/x-font-otf", "application/octet-stream"];
const FONT_EXT = /\.(woff2|woff|ttf|otf)$/i;
const MAX_ASSET_DATA = 950000;      // data URL chars (~700KB binary)
const MAX_ASSETS = 50;
const MAX_VERSION_DATA = 900000;
const MAX_VERSIONS = 60;
const MAX_TEAM_PROJECT = 900000;
const MAX_TEAM_BYTES = 5000000; // whole team is one KV value; bound its size
const MAX_TEAMS = 50;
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


async function listPrefix(env, prefix, cap) {
  const out = []; let cursor;
  do {
    const page = await env.ORDERS.list({ prefix, cursor, limit: 100 });
    for (const k of page.keys) {
      const v = await env.ORDERS.get(k.name, "json");
      if (v) out.push(v);
      if (out.length >= cap) return out;
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return out;
}
function roleOf(team, user) {
  if (!team || !user) return null;
  // Exact ownerKey match; username-only fallback only for legacy records
  // created before a uid was known (never when a uid ownerKey exists).
  const uname = user.username.toLowerCase();
  if (team.ownerKey === ownerKey(user) ||
      (!team.ownerKey && String(team.owner || "").toLowerCase() === uname) ||
      (String(team.ownerKey || "").startsWith("user:") &&
       team.ownerKey === `user:${uname}`)) return "owner";
  const r = (team.members || {})[uname];
  return ROLES.includes(r) ? r : null;
}
const canView = (r) => !!r;
const canComment = (r) => r === "owner" || r === "editor" || r === "commenter";
const canEdit = (r) => r === "owner" || r === "editor";
async function loadTeam(env, teamId) {
  if (!ID_RE.test(teamId || "")) return null;
  return env.ORDERS.get(`team:${teamId}`, "json");
}
async function saveTeam(env, team, updateIndexes = false) {
  team.updatedAt = new Date().toISOString();
  await env.ORDERS.put(`team:${team.id}`, JSON.stringify(team));
  if (!updateIndexes) return; // membership unchanged: skip index write fan-out
  const names = new Set([String(team.owner || "").toLowerCase(),
    ...Object.keys(team.members || {})]);
  for (const n of names) if (n) await env.ORDERS.put(`teamuser:${n}:${team.id}`, team.id);
}
function teamSummary(team, user) {
  return {
    id: team.id, name: team.name, owner: team.owner, role: roleOf(team, user),
    members: team.members || {},
    projects: (team.projects || []).map((p) => ({
      id: p.id, name: p.name, updatedBy: p.updatedBy, updatedAt: p.updatedAt,
      comments: (p.comments || []).length,
    })),
    updatedAt: team.updatedAt,
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  const q = new URL(request.url).searchParams;
  const type = q.get("type") || "";

  if (type === "assets") {
    const assets = await listPrefix(env, `asset:${ownerKey(user)}:`, MAX_ASSETS);
    assets.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return json({ ok: true, assets });
  }
  if (type === "versions") {
    const pid = q.get("projectId") || "";
    const prefix = pid && ID_RE.test(pid)
      ? `version:${ownerKey(user)}:${pid}:` : `version:${ownerKey(user)}:`;
    const versions = await listPrefix(env, prefix, MAX_VERSIONS);
    versions.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return json({ ok: true, versions: versions.slice(0, MAX_VERSIONS) });
  }
  if (type === "teams") {
    const ids = new Set();
    let cursor;
    do {
      const page = await env.ORDERS.list({
        prefix: `teamuser:${user.username.toLowerCase()}:`, cursor, limit: 100 });
      for (const k of page.keys) {
        const v = await env.ORDERS.get(k.name);
        if (v) ids.add(v);
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    const teams = [];
    for (const id of [...ids].slice(0, MAX_TEAMS)) {
      const team = await loadTeam(env, id);
      if (team && canView(roleOf(team, user))) teams.push(teamSummary(team, user));
    }
    teams.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return json({ ok: true, teams });
  }
  if (type === "teamProject") {
    const team = await loadTeam(env, q.get("teamId") || "");
    if (!team) return json({ error: "team not found" }, 404);
    const role = roleOf(team, user);
    if (!canView(role)) return json({ error: "not a team member" }, 403);
    const proj = (team.projects || []).find((p) => p.id === q.get("projectId"));
    if (!proj) return json({ error: "project not found" }, 404);
    return json({ ok: true, role, project: proj });
  }
  return json({ error: "unknown type" }, 400);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  const parsed = await readJson(request, 1100000);
  if (parsed.error) return json({ error: parsed.error }, parsed.status);
  const body = parsed.body && typeof parsed.body === "object" ? parsed.body : {};
  const action = str(body && body.action, 40);

  if (action === "assetAdd") {
    const kind = body.kind === "font" ? "font" : "image";
    const name = str(body.name, 120).trim() || (kind === "font" ? "font" : "image");
    const mime = str(body.mime, 80).toLowerCase();
    const dataUrl = str(body.dataUrl, MAX_ASSET_DATA + 1);
    if (dataUrl.length > MAX_ASSET_DATA)
      return json({ error: "asset too large (max about 700KB)" }, 413);
    if (kind === "image") {
      if (!IMAGE_MIME.includes(mime)) return json({ error: "image type not allowed" }, 415);
      if (!dataUrl.startsWith(`data:${mime};base64,`))
        return json({ error: "image data does not match type" }, 400);
    } else {
      if (!FONT_MIME.includes(mime) || !FONT_EXT.test(name))
        return json({ error: "font type not allowed (woff2/woff/ttf/otf)" }, 415);
      const dm = /^data:([^;,]+);base64,/.exec(dataUrl);
      if (!dm || !FONT_MIME.includes(dm[1].toLowerCase()))
        return json({ error: "font data does not match type" }, 400);
    }
    const b64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 === 1)
      return json({ error: "asset data is not valid base64" }, 400);
    if (await countPrefix(env, `asset:${ownerKey(user)}:`, MAX_ASSETS) >= MAX_ASSETS)
      return json({ error: "asset limit reached" }, 429);
    const id = "as-" + Date.now().toString(36) + "-" + randHex(8);
    const rec = { id, kind, name, mime, size: dataUrl.length, dataUrl,
      username: user.username, createdAt: new Date().toISOString() };
    await env.ORDERS.put(`asset:${ownerKey(user)}:${id}`, JSON.stringify(rec));
    return json({ ok: true, asset: rec });
  }

  if (action === "versionAdd") {
    const pid = str(body.projectId, 80);
    if (!ID_RE.test(pid)) return json({ error: "valid project id required" }, 400);
    const project = validProject(body.project);
    if (!project) return json({ error: "valid design project required or too large" }, 400);
    if (await countPrefix(env, `version:${ownerKey(user)}:${pid}:`, MAX_VERSIONS) >= MAX_VERSIONS)
      return json({ error: "version limit reached; delete old versions" }, 429);
    const id = "v-" + Date.now().toString(36) + "-" + randHex(8);
    const rec = { id, projectId: pid, name: str(body.name, 120).trim() || "Version",
      project, username: user.username,
      createdAt: new Date().toISOString() };
    await env.ORDERS.put(`version:${ownerKey(user)}:${pid}:${id}`, JSON.stringify(rec));
    return json({ ok: true, version: { id, projectId: pid, name: rec.name,
      createdAt: rec.createdAt } });
  }

  if (action === "teamCreate") {
    const name = str(body.name, 80).trim();
    if (!name) return json({ error: "team name required" }, 400);
    if (await countPrefix(env, `teamuser:${user.username.toLowerCase()}:`, MAX_TEAMS) >= MAX_TEAMS)
      return json({ error: "team limit reached" }, 429);
    const id = "tm-" + Date.now().toString(36) + "-" + randHex(8);
    const team = { id, name, owner: user.username, ownerKey: ownerKey(user),
      members: {}, projects: [], createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString() };
    await saveTeam(env, team, true);
    return json({ ok: true, team: teamSummary(team, user) });
  }

  // All remaining actions need an existing team + role check.
  const team = await loadTeam(env, str(body.teamId, 80));
  if (!team) return json({ error: "team not found" }, 404);
  const role = roleOf(team, user);

  if (action === "teamInvite") {
    if (role !== "owner") return json({ error: "owner only" }, 403);
    const target = str(body.username, 40).trim().replace(/^@/, "");
    const newRole = str(body.role, 20);
    if (!USER_RE.test(target)) return json({ error: "valid Pi username required" }, 400);
    if (!ROLES.includes(newRole)) return json({ error: "valid role required" }, 400);
    if (target.toLowerCase() === String(team.owner).toLowerCase())
      return json({ error: "owner already has full access" }, 400);
    team.members = team.members || {};
    if (Object.keys(team.members).length >= 50 && !(target.toLowerCase() in team.members))
      return json({ error: "member limit reached" }, 429);
    team.members[target.toLowerCase()] = newRole;
    await saveTeam(env, team, true);
    return json({ ok: true, team: teamSummary(team, user) });
  }
  if (action === "teamRemoveMember") {
    if (role !== "owner") return json({ error: "owner only" }, 403);
    const target = str(body.username, 40).trim().replace(/^@/, "").toLowerCase();
    if (team.members) delete team.members[target];
    await env.ORDERS.delete(`teamuser:${target}:${team.id}`);
    await saveTeam(env, team, true);
    return json({ ok: true, team: teamSummary(team, user) });
  }
  if (action === "teamSaveProject") {
    if (!canEdit(role)) return json({ error: "editor role required" }, 403);
    const project = validProject(body.project);
    if (!project) return json({ error: "valid design project required or too large" }, 400);
    const pid = ID_RE.test(str(body.projectId, 80)) ? str(body.projectId, 80)
      : "tp-" + Date.now().toString(36) + "-" + randHex(8);
    team.projects = team.projects || [];
    let proj = team.projects.find((p) => p.id === pid);
    if (!proj) {
      if (team.projects.length >= 50) return json({ error: "project limit reached" }, 429);
      proj = { id: pid, comments: [] };
      team.projects.push(proj);
    }
    proj.name = str(body.name, 120).trim() || proj.name || "Team design";
    proj.project = project;
    proj.updatedBy = user.username;
    proj.updatedAt = new Date().toISOString();
    if (JSON.stringify(team).length > MAX_TEAM_BYTES)
      return json({ error: "team storage limit reached" }, 413);
    await saveTeam(env, team);
    return json({ ok: true, projectId: pid, team: teamSummary(team, user) });
  }
  if (action === "teamComment") {
    if (!canComment(role)) return json({ error: "commenter role required" }, 403);
    const proj = (team.projects || []).find((p) => p.id === str(body.projectId, 80));
    if (!proj) return json({ error: "project not found" }, 404);
    const text = str(body.text, 500).trim();
    if (!text) return json({ error: "comment text required" }, 400);
    proj.comments = proj.comments || [];
    if (proj.comments.length >= 200) return json({ error: "comment limit reached" }, 429);
    const mine = proj.comments.filter((c) => c.username === user.username);
    const last = mine[mine.length - 1];
    if (last && Date.now() - Date.parse(last.at) < 2000)
      return json({ error: "commenting too fast" }, 429);
    proj.comments.push({ username: user.username, text, at: new Date().toISOString() });
    await saveTeam(env, team);
    return json({ ok: true, comments: proj.comments });
  }
  if (action === "teamDeleteProject") {
    if (!canEdit(role)) return json({ error: "editor role required" }, 403);
    team.projects = (team.projects || []).filter((p) => p.id !== str(body.projectId, 80));
    await saveTeam(env, team);
    return json({ ok: true, team: teamSummary(team, user) });
  }
  return json({ error: "unknown action" }, 400);
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  if (!env.ORDERS) return json({ error: "ORDERS KV binding not configured" }, 501);
  const user = await verifyPiUser(request);
  if (user.error) return json({ error: user.error }, user.status);
  const q = new URL(request.url).searchParams;
  const type = q.get("type") || "";
  const id = q.get("id") || "";
  if (type === "asset" && ID_RE.test(id)) {
    await env.ORDERS.delete(`asset:${ownerKey(user)}:${id}`);
    return json({ ok: true });
  }
  if (type === "version" && ID_RE.test(id) && ID_RE.test(q.get("projectId") || "")) {
    await env.ORDERS.delete(`version:${ownerKey(user)}:${q.get("projectId")}:${id}`);
    return json({ ok: true });
  }
  if (type === "team") {
    const team = await loadTeam(env, id);
    if (!team) return json({ error: "team not found" }, 404);
    if (roleOf(team, user) !== "owner") return json({ error: "owner only" }, 403);
    const names = new Set([String(team.owner || "").toLowerCase(),
      ...Object.keys(team.members || {})]);
    for (const n of names) if (n) await env.ORDERS.delete(`teamuser:${n}:${team.id}`);
    await env.ORDERS.delete(`team:${team.id}`);
    return json({ ok: true });
  }
  return json({ error: "unknown type" }, 400);
}
