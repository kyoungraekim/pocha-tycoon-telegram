// Pocha Tycoon Stars backend — Cloudflare Worker (free tier) + KV binding "DB"
// Secrets (wrangler secret put): BOT_TOKEN, WEBHOOK_SECRET, ADMIN_SECRET
// Never commit real values. See README.md in this folder.
const CATALOG = {
  out_neon:{stars:25,title:"Neon Street Look"}, out_cyber:{stars:35,title:"Cyber Bartender"},
  out_tux:{stars:45,title:"Black Tuxedo"}, out_silk:{stars:55,title:"Silk Hanbok Premium"},
  out_gold:{stars:75,title:"Golden Lounge Suit"},
  thm_retro:{stars:30,title:"Retro Pocha 1988"}, thm_neon:{stars:40,title:"Neon Night"},
  thm_iza:{stars:40,title:"Japanese Izakaya"}, thm_roof:{stars:50,title:"Rooftop Lounge"},
  thm_hanok:{stars:50,title:"Hanok Tavern"},
  imp_box:{stars:15,title:"Rare Ingredient Box"}, imp_fame:{stars:20,title:"Reputation Boost"},
  imp_golden:{stars:25,title:"Golden Hour Pass"}, imp_regular:{stars:25,title:"Regular Summon"},
  imp_vip:{stars:30,title:"VIP Invitation"}, imp_sales:{stars:50,title:"Sales x2 Coupon"},
};
const CORS={"Access-Control-Allow-Origin":"https://kyoungraekim.github.io","Access-Control-Allow-Headers":"content-type","Access-Control-Allow-Methods":"GET,POST,OPTIONS"};
const json=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{"content-type":"application/json",...CORS}});
async function tg(env,method,body){const r=await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});return r.json();}
async function hmac(key,msg){const k=await crypto.subtle.importKey("raw",typeof key==="string"?new TextEncoder().encode(key):key,{name:"HMAC",hash:"SHA-256"},false,["sign"]);return new Uint8Array(await crypto.subtle.sign("HMAC",k,new TextEncoder().encode(msg)));}
const hex=b=>[...b].map(x=>x.toString(16).padStart(2,"0")).join("");
export async function validateInitData(initData,botToken,maxAge=86400){
  const p=new URLSearchParams(initData);const hash=p.get("hash");if(!hash)return null;p.delete("hash");
  const data=[...p.entries()].sort(([a],[b])=>a<b?-1:1).map(([k,v])=>`${k}=${v}`).join("\n");
  const secret=await hmac("WebAppData",botToken);const calc=hex(await hmac(secret,data));
  if(calc!==hash)return null;
  if(Math.abs(Date.now()/1000-Number(p.get("auth_date")||0))>maxAge)return null;
  try{return JSON.parse(p.get("user"));}catch{return null;}
}
export default{async fetch(req,env){
  const u=new URL(req.url);
  if(req.method==="OPTIONS")return new Response(null,{headers:CORS});
  if(u.pathname==="/health")return json({ok:true,items:Object.keys(CATALOG).length});
  if(u.pathname==="/api/catalog")return json({catalog:CATALOG});
  if(u.pathname==="/api/invoice"&&req.method==="POST"){
    const{productId,initData}=await req.json().catch(()=>({}));
    const user=await validateInitData(initData||"",env.BOT_TOKEN);if(!user)return json({error:"invalid initData"},401);
    const item=CATALOG[productId];if(!item)return json({error:"unknown product"},400);
    const orderId=crypto.randomUUID();
    await env.DB.put("order:"+orderId,JSON.stringify({orderId,userId:user.id,productId,stars:item.stars,status:"pending",createdAt:Date.now()}),{expirationTtl:86400*30});
    const r=await tg(env,"createInvoiceLink",{title:item.title.slice(0,32),description:"Pocha Tycoon cosmetic/convenience item. Support: /paysupport",payload:orderId,provider_token:"",currency:"XTR",prices:[{label:item.title,amount:item.stars}]});
    if(!r.ok)return json({error:"invoice failed"},502);
    return json({invoiceUrl:r.result,orderId});
  }
  if(u.pathname==="/api/entitlements"&&req.method==="POST"){
    const{initData}=await req.json().catch(()=>({}));
    const user=await validateInitData(initData||"",env.BOT_TOKEN);if(!user)return json({error:"invalid initData"},401);
    const raw=await env.DB.get("ent:"+user.id);return json({items:raw?JSON.parse(raw):[]});
  }
  if(u.pathname==="/webhook"&&req.method==="POST"){
    if(req.headers.get("x-telegram-bot-api-secret-token")!==env.WEBHOOK_SECRET)return json({error:"bad secret"},401);
    const up=await req.json().catch(()=>({}));
    if(up.pre_checkout_query){const q=up.pre_checkout_query;const raw=await env.DB.get("order:"+q.invoice_payload);
      const o=raw?JSON.parse(raw):null;const ok=!!o&&o.status==="pending"&&o.userId===q.from.id&&o.stars===q.total_amount&&q.currency==="XTR";
      await tg(env,"answerPreCheckoutQuery",{pre_checkout_query_id:q.id,ok,...(ok?{}:{error_message:"Order unavailable. No charge made."})});}
    const m=up.message;
    if(m?.text?.startsWith("/paysupport"))await tg(env,"sendMessage",{chat_id:m.chat.id,text:"Pocha Tycoon payment support: describe your issue and include the item name and purchase date. Refunds for undelivered or defective items are issued in Stars via refundStarPayment. Telegram Support cannot refund bot purchases."});
    if(m?.successful_payment){const p=m.successful_payment;const raw=await env.DB.get("order:"+p.invoice_payload);
      if(raw){const o=JSON.parse(raw);
        if(o.status!=="paid"){o.status="paid";o.chargeId=p.telegram_payment_charge_id;o.paidAt=Date.now();
          await env.DB.put("order:"+o.orderId,JSON.stringify(o));
          await env.DB.put("charge:"+p.telegram_payment_charge_id,o.orderId);
          const eraw=await env.DB.get("ent:"+o.userId);const items=eraw?JSON.parse(eraw):[];
          items.push({productId:o.productId,orderId:o.orderId,chargeId:p.telegram_payment_charge_id,at:o.paidAt});
          await env.DB.put("ent:"+o.userId,JSON.stringify(items));}}
      await tg(env,"sendMessage",{chat_id:m.chat.id,text:"Payment received. Your item is now available in Pocha Tycoon. Support: /paysupport"});}
    if(m?.refunded_payment){const cid=m.refunded_payment.telegram_payment_charge_id;const oid=await env.DB.get("charge:"+cid);
      if(oid){const raw=await env.DB.get("order:"+oid);if(raw){const o=JSON.parse(raw);o.status="refunded";await env.DB.put("order:"+oid,JSON.stringify(o));
        const eraw=await env.DB.get("ent:"+o.userId);const items=(eraw?JSON.parse(eraw):[]).filter(x=>x.orderId!==oid);
        await env.DB.put("ent:"+o.userId,JSON.stringify(items));}}}
    return json({ok:true});
  }
  if(u.pathname==="/admin/refund"&&req.method==="POST"){
    if(req.headers.get("authorization")!=="Bearer "+env.ADMIN_SECRET)return json({error:"unauthorized"},401);
    const{orderId}=await req.json().catch(()=>({}));const raw=await env.DB.get("order:"+orderId);
    if(!raw)return json({error:"order not found"},404);const o=JSON.parse(raw);
    if(o.status!=="paid")return json({error:"not paid"},400);
    const r=await tg(env,"refundStarPayment",{user_id:o.userId,telegram_payment_charge_id:o.chargeId});
    return json({ok:!!r.ok},r.ok?200:502);
  }
  return json({error:"not found"},404);
}};
