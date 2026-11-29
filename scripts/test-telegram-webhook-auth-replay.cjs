const assert = require('node:assert/strict');
const harness = require('./lib/rentalTestHarness.cjs');
const routes = [];
harness.setMock('convex/server', { ...require('convex/server'), httpRouter: () => ({ route: route => routes.push(route) }) });
harness.load('convex/http.ts');
const handler = routes.find(route => route.path === '/telegram' && route.method === 'POST').handler;
const chat = harness.load('convex/chat.ts'), changes = harness.load('convex/changes.ts');
const prior = Object.fromEntries(['TELEGRAM_WEBHOOK_SECRET','TELEGRAM_ADMIN_CHAT_ID','TELEGRAM_BOT_TOKEN'].map(key => [key, process.env[key]]));
const oldFetch = global.fetch;
const scheduled = [];
let serial = Promise.resolve(), mutationCalls = 0, actionCalls = 0;
const ctx = { db: harness.db, scheduler: { runAfter: async (...args) => scheduled.push(args) },
  runQuery: (ref,args) => changes[ref.split('.')[1]].handler(ctx,args),
  runMutation: (ref,args) => { mutationCalls++; const task=serial.then(() => ref === 'chat._adminReply' ? chat._adminReply.handler(ctx,args) : changes[ref.split('.')[1]].handler(ctx,args)); serial=task.catch(()=>{}); return task; },
  runAction: (ref,args) => { actionCalls++; assert.equal(ref,'changes.resolveChange'); return changes.resolveChange.handler(ctx,args); } };
const request = (body, secret = 'fixture-secret') => new Request('https://fixture.invalid/telegram', { method:'POST', headers:{'content-type':'application/json','x-telegram-bot-api-secret-token':secret}, body:JSON.stringify(body) });

async function main() {
  process.env.TELEGRAM_WEBHOOK_SECRET='fixture-secret';process.env.TELEGRAM_ADMIN_CHAT_ID='-100123';process.env.TELEGRAM_BOT_TOKEN='123456:fixture';global.fetch=async()=>({ok:true,json:async()=>({ok:true})});
  const oldAccount=harness.put('accounts',{email:'old-chat@example.invalid'});harness.put('chat_threads',{accountId:oldAccount._id,escalated:true,gafferGeneration:1,tgMessageId:55,tgChatId:'-100124',updatedAt:Date.now()});const legacyAccount=harness.put('accounts',{email:'unknown-chat@example.invalid'});harness.put('chat_threads',{accountId:legacyAccount._id,escalated:true,gafferGeneration:1,tgMessageId:55,updatedAt:Date.now()});
  const account=harness.put('accounts',{email:'telegram-auth@example.invalid'}),thread=harness.put('chat_threads',{accountId:account._id,escalated:true,gafferGeneration:1,tgMessageId:55,tgChatId:'-100123',updatedAt:Date.now(),unreadOwner:0,unreadRenter:0});
  const reply={update_id:101,message:{chat:{id:-100123},reply_to_message:{message_id:55},text:'The team is checking.'}};
  assert.equal((await handler(ctx,request(reply,'wrong-secret'))).status,403);
  assert.equal((await handler(ctx,request({...reply,message:{...reply.message,chat:{id:999}}}))).status,403);
  assert.equal((await handler(ctx,request({...reply,message:{...reply.message,chat:undefined}}))).status,403);
  assert.equal(mutationCalls,0,'Bad secret and foreign or missing chats cannot reach a mutation');
  process.env.TELEGRAM_WEBHOOK_SECRET='rotated-secret';assert.equal((await handler(ctx,request(reply))).status,403,'A rotated webhook secret rejects the previous value');process.env.TELEGRAM_WEBHOOK_SECRET='fixture-secret';
  assert.equal((await handler(ctx,request({...reply,callback_query:{id:'foreign-callback',data:'chg:decline:bad',message:{chat:{id:999}}}}))).status,403,'Mixed updates cannot bypass either chat check');
  delete process.env.TELEGRAM_ADMIN_CHAT_ID;assert.equal((await handler(ctx,request(reply))).status,403);process.env.TELEGRAM_ADMIN_CHAT_ID='-100124';assert.equal((await handler(ctx,request(reply))).status,403);process.env.TELEGRAM_ADMIN_CHAT_ID='-100123';
  delete process.env.TELEGRAM_BOT_TOKEN;assert.equal((await handler(ctx,request(reply))).status,403,'A missing bot identity cannot record an unscoped replay key');process.env.TELEGRAM_BOT_TOKEN='123456:fixture';
  const results=await Promise.all([handler(ctx,request(reply)),handler(ctx,request(reply))]);assert(results.every(response=>response.status===200));assert.equal(harness.tables.get('messages').filter(row=>row.sender==='owner'&&row.accountId===account._id).length,1,'Concurrent Telegram update replays create one renter-visible reply');assert.equal(harness.tables.get('telegram_reply_receipts').filter(row=>row.updateId===101&&row.botId==='123456').length,1);
  assert(!(harness.tables.get('messages')??[]).some(row=>row.accountId===oldAccount._id||row.accountId===legacyAccount._id),'A message-ID collision in another or unknown chat cannot route to its thread');
  assert.equal((await handler(ctx,request({...reply,update_id:102,message:{...reply.message,text:'A second reply'}}))).status,200);assert.equal(harness.tables.get('messages').filter(row=>row.sender==='owner'&&row.accountId===account._id).length,2,'A distinct authorized update still sends');
  const firstReply=harness.tables.get('messages').find(row=>row.sender==='owner'&&row.text==='The team is checking.');await harness.db.delete(firstReply._id);process.env.TELEGRAM_BOT_TOKEN='123456:rotated';await handler(ctx,request(reply));assert.equal(harness.tables.get('messages').filter(row=>row.sender==='owner'&&row.accountId===account._id).length,1,'A same-bot token rotation and message deletion cannot replay a reply');
  process.env.TELEGRAM_BOT_TOKEN='654321:new-bot';await handler(ctx,request(reply));assert.equal(harness.tables.get('messages').filter(row=>row.sender==='owner'&&row.accountId===account._id).length,2,'A different bot has its own update ID namespace');assert(harness.tables.get('telegram_reply_receipts').every(row=>!('text' in row)&&!('accountId' in row)),'Durable receipts contain no message text or account ID');
  const change=harness.put('booking_change_requests',{accountId:account._id,status:'pending',type:'reschedule'});
  let invalidMutationCalls=0;
  const invalidActionContext={...ctx,runQuery:async()=>({status:'pending',type:'reschedule'}),runMutation:async()=>{invalidMutationCalls++;return {ok:true}}};
  await assert.rejects(changes.resolveChange.handler(invalidActionContext,{requestId:change._id,action:'unknown'}),/invalid.*action/i,'An unexpected action must never be interpreted as approval');
  assert.equal(invalidMutationCalls,0);
  let invalidActionCalls=0;
  const invalidTypeContext={...ctx,runQuery:async()=>({status:'pending',type:'unknown'}),runAction:async()=>{invalidActionCalls++}};
  await assert.rejects(changes.resolveChange.handler(invalidTypeContext,{requestId:change._id,action:'approve'}),/invalid.*type/i,'An unknown request type cannot invoke an extension payment');
  assert.equal(invalidActionCalls,0);
  let extensionDecisions=0;
  const extensionContext={...ctx,runQuery:async()=>({status:'pending',type:'extend'}),runMutation:async()=>{extensionDecisions++;return {ok:true}},runAction:async()=>{extensionDecisions++}};
  await changes.resolveChange.handler(extensionContext,{requestId:change._id,action:'approve'});
  await changes.resolveChange.handler(extensionContext,{requestId:change._id,action:'decline'});
  assert.equal(extensionDecisions,0,'Telegram extension buttons cannot decide without a snapshot of what the owner saw');
  const callback={update_id:103,callback_query:{id:'cb-fixture',data:`chg:decline:${change._id}`,message:{chat:{id:999},message_id:77}}};
  assert.equal((await handler(ctx,request(callback))).status,403);assert.equal(change.status,'pending');assert.equal(actionCalls,0,'A foreign callback cannot invoke change resolution');
  callback.callback_query.message.chat.id=-100123;await Promise.all([handler(ctx,request(callback)),handler(ctx,request(callback))]);assert.equal(change.status,'declined');assert.equal(harness.tables.get('messages').filter(row=>row.sender==='system'&&row.text.includes("couldn't make that change")).length,1,'Replayed callback declines only once');
  const answers=[];global.fetch=async(_url,options)=>{answers.push(JSON.parse(options.body));return {ok:true,json:async()=>({ok:true})}};const raceContext={...ctx,runQuery:async()=>({status:'pending',type:'reschedule'}),runMutation:async()=>({ok:false,reason:'gone'})};await changes.resolveChange.handler(raceContext,{requestId:change._id,action:'decline',callbackQueryId:'stale-decline'});assert.equal(answers[0].text,'Already handled','A raced decline cannot falsely claim it won');answers.length=0;await changes.resolveChange.handler(raceContext,{requestId:change._id,action:'approve',callbackQueryId:'stale-approve'});assert.equal(answers[0].text,'Already handled','A raced approval cannot falsely claim unavailable/declined');
  assert.equal(thread.escalated,true);console.log('PASS Telegram webhook secret + admin-chat authorization, rotation, concurrent reply replay and callback idempotency');
}
main().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>{global.fetch=oldFetch;for(const [key,value] of Object.entries(prior))value===undefined?delete process.env[key]:process.env[key]=value;});
