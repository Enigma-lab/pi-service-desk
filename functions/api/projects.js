// Design projects for signed-in Pi users, stored in KV binding ORDERS.
// Identity verified server-side; users can only access their own projects.
import { json, verifyPiUser } from "./_auth.js";
const str=(v,n)=>String(v==null?"":v).slice(0,n);
function ownerKey(user){return user.uid?`uid:${user.uid}`:`user:${user.username.toLowerCase()}`}
const MAX_PROJECTS=50;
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


export async function onRequestGet(context){
  const {request,env}=context;
  if(!env.ORDERS)return json({error:"ORDERS KV binding not configured"},501);
  const user=await verifyPiUser(request);
  if(user.error)return json({error:user.error},user.status);
  const prefix=`project:${ownerKey(user)}:`;
  const out=[];let cursor;
  do{
    const page=await env.ORDERS.list({prefix,cursor,limit:100});
    for(const k of page.keys){if(out.length>=100)break;const v=await env.ORDERS.get(k.name,"json");if(v)out.push(v)}
    cursor=page.list_complete?undefined:page.cursor;
  }while(cursor);
  out.sort((a,b)=>String(b.updatedAt||"").localeCompare(String(a.updatedAt||"")));
  return json({ok:true,projects:out.slice(0,50)});
}

export async function onRequestPost(context){
  const {request,env}=context;
  if(!env.ORDERS)return json({error:"ORDERS KV binding not configured"},501);
  const user=await verifyPiUser(request);
  if(user.error)return json({error:user.error},user.status);
  const parsed=await readJson(request,1100000);
  if(parsed.error)return json({error:parsed.error},parsed.status);
  const body=parsed.body&&typeof parsed.body==="object"?parsed.body:{};
  const id=str(body.id,60);
  if(!/^[A-Za-z0-9-]{4,60}$/.test(id))return json({error:"valid project id required"},400);
  if(!body.project||typeof body.project!=="object"||Array.isArray(body.project))
    return json({error:"valid design project required"},400);
  const project=cleanProject(body.project);
  if(!project||JSON.stringify(project).length>900000)
    return json({error:"project invalid or too large; reduce uploaded image size"},413);
  const key=`project:${ownerKey(user)}:${id}`;
  if(!(await env.ORDERS.get(key))&&
     await countPrefix(env,`project:${ownerKey(user)}:`,MAX_PROJECTS)>=MAX_PROJECTS)
    return json({error:"project limit reached"},429);
  const record={id,name:str(body.name,120).trim()||"Untitled design",project,
    username:user.username,updatedAt:new Date().toISOString()};
  await env.ORDERS.put(key,JSON.stringify(record));
  return json({ok:true,project:record});
}

export async function onRequestDelete(context){
  const {request,env}=context;
  if(!env.ORDERS)return json({error:"ORDERS KV binding not configured"},501);
  const user=await verifyPiUser(request);
  if(user.error)return json({error:user.error},user.status);
  const id=new URL(request.url).searchParams.get("id")||"";
  if(!/^[A-Za-z0-9-]{4,60}$/.test(id))return json({error:"valid project id required"},400);
  await env.ORDERS.delete(`project:${ownerKey(user)}:${id}`);
  return json({ok:true});
}
