// Design projects for signed-in Pi users, stored in KV binding ORDERS.
// Identity verified server-side; users can only access their own projects.
import { json, verifyPiUser } from "./_auth.js";
const str=(v,n)=>String(v==null?"":v).slice(0,n);
function ownerKey(user){return user.uid?`uid:${user.uid}`:`user:${user.username.toLowerCase()}`}

export async function onRequestGet(context){
  const {request,env}=context;
  if(!env.ORDERS)return json({error:"ORDERS KV binding not configured"},501);
  const user=await verifyPiUser(request);
  if(user.error)return json({error:user.error},user.status);
  const prefix=`project:${ownerKey(user)}:`;
  const out=[];let cursor;
  do{
    const page=await env.ORDERS.list({prefix,cursor,limit:100});
    for(const k of page.keys){const v=await env.ORDERS.get(k.name,"json");if(v)out.push(v)}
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
  let body;try{body=await request.json()}catch{return json({error:"Invalid JSON"},400)}
  const id=str(body&&body.id,60);
  if(!/^[A-Za-z0-9-]{4,60}$/.test(id))return json({error:"valid project id required"},400);
  const raw=JSON.stringify(body.project||{});
  if(raw.length>900000)return json({error:"project too large; reduce uploaded image size"},413);
  const record={id,name:str(body.name,120)||"Untitled design",project:body.project||{},
    username:user.username,updatedAt:new Date().toISOString()};
  await env.ORDERS.put(`project:${ownerKey(user)}:${id}`,JSON.stringify(record));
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
