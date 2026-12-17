const assert=require("node:assert/strict"),fs=require("node:fs"),http=require("node:http"),os=require("node:os"),path=require("node:path");
const {launchHeadlessChrome}=require("./lib/headlessChrome.cjs");
const esbuild=require("esbuild"),postcss=require("postcss"),source=fs.readFileSync("scripts/test-membership-browser.cjs","utf8");
const connect=new Function("require",source.slice(0,source.indexOf("const { ConvexHttpClient }"))+"\nreturn connect;")(require),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
 const bundle=await esbuild.build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{NativeReviewModeration}from'./src/components/admin/NativeReviewModeration';createRoot(document.getElementById('root')).render(<main style={{padding:16}}><NativeReviewModeration/></main>);`,resolveDir:process.cwd(),loader:"jsx"},alias:{"@":path.join(process.cwd(),"src")},bundle:true,write:false,plugins:[{name:"fixtures",setup(build){build.onResolve({filter:/^convex\/react$|_generated\/api$/},args=>({path:args.path,namespace:"fixture"}));build.onLoad({filter:/.*/,namespace:"fixture"},args=>({loader:"jsx",contents:args.path==="convex/react"?`export const useQuery=(reference,args)=>args==='skip'?undefined:String(reference)==='admin'?args?.token!=='bad-admin':{authorized:true,items:[{_id:'review_fixture',bookingId:'booking_fixture',author:'Renter Example',rating:4,text:'A thoughtful rental review that needs a quick moderation pass.',product:'Cinema camera',date:Date.UTC(2026,10,20)}]};export const useMutation=()=>async args=>{window.calls.push(args);if(window.stallModeration)return new Promise(resolve=>window.finishModeration=resolve);return{status:args.decision==='approve'?'approved':'rejected'}};export const useConvex=()=>({query:async(reference,args)=>{window.reads.push(args);return window.moderationStatus??{status:'pending'}}});`: `export const api={bookings:{adminAuthorized:'admin'},reviews:{adminPendingNative:'pending',adminNativeModerationStatus:'status',moderateNative:'moderate'}};` }));}}]});
 const css=await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync("src/app/globals.css","utf8"),{from:path.resolve("src/app/globals.css")});
 const server=http.createServer((request,response)=>{if(request.url==="/bundle.js"){response.setHeader("content-type","text/javascript");return response.end(bundle.outputFiles[0].text);}if(request.url==="/style.css"){response.setHeader("content-type","text/css");return response.end(css.css);}response.setHeader("content-type","text/html");response.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="background:#111;color:white"><div id="root"></div><script>window.calls=[];window.reads=[];const schedule=window.setTimeout;window.setTimeout=(fn,ms,...args)=>schedule(fn,ms===45000?150:ms,...args);localStorage.setItem("dbc_admin","fixture-admin")</script><script src="/bundle.js"></script>');});
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));const temporary=fs.mkdtempSync(path.join(os.tmpdir(),"dbc-review-moderation-")),browser=await launchHeadlessChrome({directory:temporary}),chrome=browser.chrome;let client;
 try{
  const port=browser.port;assert(port,"Headless Chrome starts for the review moderation fixture");process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd("Page.enable");
  for(const width of [320,390,1440]){await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<640});await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/`});for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-testid=review-moderation-card]")');attempt++)await wait(100);assert.equal(await client.evaluate('document.documentElement.scrollWidth>innerWidth'),false,`Moderation UI fits ${width}px`);const card=await client.evaluate('(()=>{const r=document.querySelector("[data-testid=review-moderation-card]").getBoundingClientRect();return{left:r.left,right:r.right}})()');assert(card.left>=0&&card.right<=width,`Review card stays inside ${width}px: ${JSON.stringify(card)}`);if(width===320){const image=await client.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync("/tmp/dbc-review-moderation-320.png",Buffer.from(image.data,"base64"));}}
  await client.evaluate(`document.querySelector('[aria-label="Rejection note for Renter Example"]').value=''`);await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Keep private')).click()`);assert.equal((await client.evaluate("window.calls")).length,0,"Reject requires a private reason");
  await client.cmd("Emulation.setDeviceMetricsOverride",{width:320,height:470,deviceScaleFactor:1,mobile:true});
  await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Keep private')).click()`);
  const validationImage=await client.cmd("Page.captureScreenshot",{format:"png"});
  fs.writeFileSync(`/tmp/dbc-moderation-validation-${process.env.DBC_MODERATION_CAPTURE || 'after'}-320.png`,Buffer.from(validationImage.data,"base64"));
  const expectedValidation={focused:true,invalid:'true',errorInCard:true,errorVisible:true,noteVisible:true,actionHeight:44};
  const readValidation=()=>client.evaluate(`(()=>{
    const note=document.querySelector('[aria-label="Rejection note for Renter Example"]');
    const alert=document.getElementById(note.getAttribute('aria-describedby'));
    const action=[...document.querySelectorAll('button')].find(button=>button.textContent==='Keep private');
    return {focused:document.activeElement===note,invalid:note.getAttribute('aria-invalid'),
      errorInCard:!!alert?.closest('[data-testid="review-moderation-card"]'),
      errorVisible:!!alert&&alert.getBoundingClientRect().bottom<=innerHeight,
      noteVisible:note.getBoundingClientRect().bottom<=innerHeight,actionHeight:action.getBoundingClientRect().height};
  })()`);
  let validation;const validationDeadline=Date.now()+2000;
  do{validation=await readValidation();if(JSON.stringify(validation)===JSON.stringify(expectedValidation))break;if(Date.now()>=validationDeadline)break;await wait(50);}while(true);
  assert.deepEqual(validation,expectedValidation,'A short phone brings focus and the inline reason requirement into view');
  await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Rejection note for Renter Example"]'),setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(input,'Remove personal contact details.');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Keep private')).click()`);await wait(60);assert.deepEqual(await client.evaluate("window.calls"),[{token:"fixture-admin",reviewId:"review_fixture",submissionDate:Date.UTC(2026,10,20),decision:"reject",note:"Remove personal contact details."}]);assert.match(await client.evaluate("document.body.textContent"),/The renter can revise it/);
  assert.equal(await client.evaluate(`document.querySelector('input[type="checkbox"]').checked`),false,"Sharing defaults off");
  await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Rejection note for Renter Example"]'),setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(input,'Please remove personal contact details.');input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('input[type="checkbox"]').click();})()`);
  await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Keep private')).click()`);
  for(let attempt=0;attempt<30&&await client.evaluate("window.calls.length")<2;attempt++)await wait(50);
  assert.deepEqual((await client.evaluate("window.calls"))[1],{token:"fixture-admin",reviewId:"review_fixture",submissionDate:Date.UTC(2026,10,20),decision:"reject",note:"Please remove personal contact details.",shareNoteWithRenter:true});
  assert.match(await client.evaluate("document.body.textContent"),/The renter can see your note and revise it/);

  const approve = `[...document.querySelectorAll('button')].find(button=>button.textContent==='Approve & publish')`;
  const reject = `[...document.querySelectorAll('button')].find(button=>button.textContent==='Keep private')`;
  await client.evaluate(`window.stallModeration=true;${approve}.click();${approve}.click();${reject}.click()`);
  for(let attempt=0;attempt<30&&await client.evaluate('window.reads.length')===0;attempt++)await wait(30);
  assert.equal(await client.evaluate('window.calls.length'),3,'Same-tick repeated and opposite decisions are blocked');
  assert.equal(await client.evaluate(`${approve}.disabled`),true,'Decision remains fenced while its outcome is uncertain');
  assert.match(await client.evaluate('document.body.textContent'),/review is still pending/);
  await client.evaluate(`window.moderationStatus={status:'approved'};[...document.querySelectorAll('button')].find(button=>button.textContent==='Check review status').click()`);
  await wait(60);
  assert.equal(await client.evaluate('window.calls.length'),3,'Checking the outcome does not issue another moderation write');
  assert.deepEqual((await client.evaluate('window.reads')).map(row=>row.readAttempt),[1,2]);
  assert.match(await client.evaluate('document.body.textContent'),/Review approved and published/);
  await client.evaluate(`window.moderationStatus={status:'pending'};${approve}.click()`);
  for(let attempt=0;attempt<30&&await client.evaluate('window.reads.length')<3;attempt++)await wait(30);
  assert.match(await client.evaluate('document.body.textContent'),/review is still pending/);
  await client.evaluate(`window.finishModeration({status:'approved'})`);
  await wait(60);
  assert.match(await client.evaluate('document.body.textContent'),/Review approved and published/,'The original late receipt settles the same session');
  assert.equal(await client.evaluate('window.calls.length'),4);
  await client.evaluate(`${approve}.click();[...document.querySelectorAll('button')].find(button=>button.textContent==='Lock admin').click()`);
  await wait(60);
  assert.equal(await client.evaluate('window.calls.length'),5);
  await client.evaluate(`window.finishModeration({status:'approved'});`);
  await wait(60);
  assert.doesNotMatch(await client.evaluate('document.body.textContent'),/Review approved and published/,'An earlier admin session cannot show a receipt after lock');
  assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="review-moderation-card"]').length`),0);
  console.log("PASS native review moderation UI: admin-only queue, explicit rejection reason, responsive cards at 320/390/1440px, duplicate guard, read-only status recovery and session-scoped late receipts.");
 }finally{if(client)client.close();if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once("exit",resolve));chrome.kill();await done;}server.close();await wait(200);await fs.promises.rm(temporary,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
})().catch(error=>{console.error(error);process.exitCode=1;});
