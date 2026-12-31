// Mock-KV attack tests. Run: node tests/security.test.mjs
import assert from "node:assert";
class KV{constructor(){this.m=new Map()}
 async get(k,t){const v=this.m.get(k);if(v==null)return null;return t==="json"?JSON.parse(v):v}
 async put(k,v){this.m.set(k,String(v))}
 async delete(k){this.m.delete(k)}
 async list({prefix="",cursor,limit=1000}={}){const keys=[...this.m.keys()].filter(k=>k.startsWith(prefix)).sort();const start=cursor?Number(cursor):0;const page=keys.slice(start,start+limit);return{keys:page.map(name=>({name})),list_complete:start+limit>=keys.length,cursor:String(start+limit)}}}
const payments={
 pay1:{identifier:"pay1",user_uid:"u1",amount:80,direction:"user_to_app",network:"Pi Network",status:{developer_approved:true,developer_completed:true,transaction_verified:true},transaction:{txid:"tx1",verified:true}},
 payCheap:{identifier:"payCheap",user_uid:"u1",amount:2,direction:"user_to_app",network:"Pi Network",status:{developer_approved:true,developer_completed:true,transaction_verified:true},transaction:{txid:"tx2",verified:true}},
 payOther:{identifier:"payOther",user_uid:"u2",amount:80,direction:"user_to_app",network:"Pi Network",status:{developer_approved:true,developer_completed:true,transaction_verified:true},transaction:{txid:"tx3",verified:true}},
};
globalThis.fetch=async(url,opts={})=>{
 const u=String(url);
 if(u.endsWith("/v2/me")){const tok=(opts.headers.Authorization||"").replace("Bearer ","");
  const users={tok1:{uid:"u1",username:"alice"},tok2:{uid:"u2",username:"bob"},admin:{uid:"ua",username:"Enigma8686"}};
  return users[tok]?Response.json(users[tok]):new Response("{}",{status:401});}
 const m=u.match(/\/v2\/payments\/([^/]+)(\/approve|\/complete)?$/);
 if(m&&payments[m[1]])return Response.json(payments[m[1]]);
 return new Response("{}",{status:404});
};
const env={ORDERS:new KV(),PI_API_KEY:"test",ADMIN_PI_USERNAME:"Enigma8686"};
const req=(path,token,body,method="POST")=>new Request("https://x.test"+path,{method,headers:{...(token?{Authorization:"Bearer "+token}:{}),"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});
const orders=await import("../functions/api/orders.js");
const approve=await import("../functions/api/payments/approve.js");
const complete=await import("../functions/api/payments/complete.js");
// unauthenticated approve/complete blocked
assert.equal((await approve.onRequestPost({request:req("/api/payments/approve",null,{paymentId:"pay1"}),env})).status,401);
assert.equal((await complete.onRequestPost({request:req("/api/payments/complete","tok2",{paymentId:"pay1",txid:"tx1"}),env})).status,403);
// client price tampering: bundle service is 80, cheap 2 Pi payment must not mark paid
let r=await orders.onRequestPost({request:req("/api/orders","tok1",{code:"NSD-AAAA1111",service:"bundle",price:2,paymentId:"payCheap",name:"x"}),env});
let d=await r.json();assert.equal(d.order.price,80);assert.equal(d.order.status,"payment-pending");
// correct payment pays
r=await orders.onRequestPost({request:req("/api/orders","tok1",{code:"NSD-AAAA1111",service:"bundle",price:2,paymentId:"pay1",name:"x"}),env});
d=await r.json();assert.equal(d.order.status,"paid");assert.equal(d.order.txid,"tx1");
// payment reuse for another order blocked
r=await orders.onRequestPost({request:req("/api/orders","tok1",{code:"NSD-BBBB2222",service:"bundle",paymentId:"pay1"}),env});
assert.equal(r.status,409);
// other user's payment cannot pay my order
r=await orders.onRequestPost({request:req("/api/orders","tok1",{code:"NSD-CCCC3333",service:"bundle",paymentId:"payOther"}),env});
d=await r.json();assert.equal(d.order.status,"payment-pending");
// paid order immutable / cannot downgrade
r=await orders.onRequestPost({request:req("/api/orders","tok1",{code:"NSD-AAAA1111",service:"post",paymentId:"payCheap"}),env});
assert.equal(r.status,409);
// unknown service rejected; oversized body rejected
r=await orders.onRequestPost({request:req("/api/orders","tok1",{code:"NSD-DDDD4444",service:"free-money",price:0}),env});
assert.equal(r.status,400);
r=await orders.onRequestPost({request:req("/api/orders","tok1",{code:"NSD-EEEE5555",service:"post",request:"x".repeat(40000)}),env});
assert.equal(r.status,413);
// design bundle + options server pricing: 3 items 10% off, qty2 rush source
const {orderListPrice}=await import("../functions/api/_catalog.js");
assert.equal(orderListPrice({service:"design-ig-post",quantity:2,rush:true,sourceFile:true}),Math.round(8*2*1.5*1.25));
assert.equal(orderListPrice({service:"design-bundle",bundleItems:["ig-post","ig-story","reels-cover","ig-post"]}),Math.round((8+8+6)*0.9));
assert.equal(orderListPrice({service:"design-bundle",bundleItems:["nope"]}),null);
console.log("security core tests passed");
