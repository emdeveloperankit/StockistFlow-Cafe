import { createHash } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import app from './worker.mjs';
test('registration alerts only after a committed new claim',async t=>{
  let customer,coupon,requests=[],pending=[],status=200;
  const env={WA_OWNER:'15550001111', WA_TEST_PHONE_ID:'123456789', WA_TEST_TOKEN:'mock',DB:{
    prepare(sql){return {all:async()=>({results:[]}),bind(...args){return {sql,args,run:async()=>{if(sql.startsWith('UPDATE coupons')) coupon.used=args[0];return {meta:{changes:1}}},first:async()=>{
      if(sql.includes('JOIN whatsapp_consent')) return {name:'Test',phone:'9000000000'};
      if(sql.includes("k='review'")) return {v:'https://share.google/example'};
      if(sql.includes('WHERE bill=')) return null;
      if(sql.includes('customerTest')) return {v: createHash('sha256').update('9000000000').digest('hex')};
      if(sql.includes('limits')) return {n:1};
      if(sql.includes('FROM people')) return customer;
      if(sql.includes('FROM coupons')) return coupon;
    }}}}},
    async batch([person,,claim]){
      customer={id:person.args[0]};
      const [id,cid,code,token,pct,desk,issued,expires]=claim.args;
      coupon={id,cid,code,token,pct,desk,issued,expires};
    }
  }};
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    requests.push({url,init,body:JSON.parse(init.body),committed:!!coupon});
    return Response.json(status===200?{messages:[{id:'mock'}]}:{error:{code:190}},{status});
  });
  async function claim(data={}){
    const r=await app.fetch(new Request('https://example.org/claim',{method:'POST', headers:{'content-type':'application/json'},body:JSON.stringify({name:'Test',phone:'9000000000',consent:true,table:'05',...data})}),env,{waitUntil:p=>pending.push(p)});
    await Promise.all(pending);return [r.status,await r.json()];
  }
  assert.equal((await claim({consent:false}))[0],400);
  assert.equal(requests.length,0);
  const [s,receipt]=await claim({bday:'15-08'});assert.equal(s,200);
  const first=requests[0];assert.ok(first.committed);assert.equal(first.init.redirect,'manual');
  assert.equal(first.body.to,env.WA_OWNER);
  for (const field of ['Name: Test','Mobile: +91 90XXXXXX00','Birthday: 15 August','Discount: '+receipt.pct+'% OFF','Status: Successfully registered']) assert.ok(first.body.text.body.includes(field));
  assert.equal(first.url,'https://graph.facebook.com/v25.0/123456789/messages');
  assert.ok(first.body.text.body.includes(receipt.code));
  assert.ok(first.body.text.body.includes('Table: 05'));
  assert.ok(!first.body.text.body.includes('9000000000'));
  assert.equal((await claim({token:receipt.token}))[0],200);
  assert.equal((await claim())[0],409);
  assert.equal(requests.length,1);
  customer=coupon=null;
  const [ok, sent]=await claim({whatsapp:true});
  assert.equal(ok,200);
  assert.equal(requests.length,3);
  const message=requests.find(r=>r.body.to==='919000000000').body.text.body;
  assert.ok(message.includes(sent.code.slice(0,5)+'-'+sent.code.slice(5)));
  assert.ok(message.includes(sent.expiry));
  await claim({token:sent.token,whatsapp:true});
  assert.equal(requests.length,3);
  env.ADMIN='mock';
  async function pay(route){
    const r=await app.fetch(new Request('https://example.org/staff/'+route,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer mock'},body:JSON.stringify({code:sent.code,amount:800,bill:'TEST-1'})}),env,{waitUntil:p=>pending.push(p)});
    await Promise.all(pending);
    return r.status;
  }
  assert.equal(await pay('check'),200);
  assert.equal(requests.length,3);
  assert.equal(await pay('redeem'),200);
  assert.equal(await pay('redeem'),409);
  assert.equal(requests.length,4);
  assert.equal(requests[3].body.to,'919000000000');
  assert.ok(requests[3].body.text.body.includes('https://share.google/example'));
  customer=coupon=null;
  await claim({phone:'9000000001',whatsapp:true});
  assert.equal(requests.length,5);
  customer=coupon=null;status=401;
  assert.equal((await claim())[0],200);assert.equal(requests.length,6);
  customer=coupon=null;delete env.WA_TEST_TOKEN;
  assert.equal((await claim())[0],200);assert.equal(requests.length,6);
});

import { formatOwnerAlert } from './owner-alert.mjs';
test('IST rollover, midnight, noon and missing birthday', () => {
  const visit={name:'Test',phone:'9876543210',desk:'5',pct:15,code:'ABC',issued:Date.parse('2026-12-31T18:35:00Z')};
  const message=formatOwnerAlert(visit);
  for(const value of ['12:05 AM IST','1 January 2027','Birthday: Not provided','Table: 05','98XXXXXX10']) assert.ok(message.includes(value));
  assert.ok(formatOwnerAlert({...visit,issued:visit.issued+43200000}).includes('12:05 PM IST'));
});
