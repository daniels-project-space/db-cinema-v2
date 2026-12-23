const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict"), fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path"), esbuild = require("esbuild");
const root = path.resolve(__dirname, "..");
const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helper.slice(0, helper.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
  const bundle = await esbuild.build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{PendingCheckoutPhoto}from'./src/components/account/PendingCheckoutPhoto';const root=createRoot(document.querySelector('#root'));window.render=token=>root.render(<PendingCheckoutPhoto token={token}/>);window.render('first');`, resolveDir: root, loader: "tsx" }, bundle:true, write:false, platform:"browser", format:"iife", jsx:"automatic", plugins:[{name:"mocks",setup(build){
    build.onResolve({filter:/^(convex\/react|@cvx\/_generated\/api|@\/lib\/convexHttpSite)$/},args=>({path:args.path,namespace:"mock"}));
    build.onLoad({filter:/.*/,namespace:"mock"},args=>({loader:"js",contents:args.path==="convex/react" ? `export const useQuery=(_,args)=>({bookingId:args.token+'-booking'});export const useMutation=()=>async args=>{window.decisions.push(args);return {ok:true}}` : args.path==="@cvx/_generated/api" ? `export const api={checkoutPhotoAdoption:{pending:'pending',decide:'decide'}}` : `export const convexHttpSiteUrl=()=> 'https://fixture.invalid'`}));
  }}] });
  const server=http.createServer((req,res)=>{
    if(req.url==="/bundle.js"){res.setHeader("Content-Type","text/javascript");return res.end(bundle.outputFiles[0].text);}
    res.setHeader("Content-Type","text/html");res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script>
    window.decisions=[];window.requests=[];window.fetch=async(_,options)=>{
      const token=options.headers.Authorization;window.requests.push(token);
      if(window.requests.length===1)return new Response('',{status:503});
      if(token==='Bearer second')return new Promise(resolve=>window.finishSecond=resolve);
      return new Response(new Blob([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII='),c=>c.charCodeAt(0))],{type:'image/png'}),{status:200});
    };</script><script src="/bundle.js"></script>`);
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),"dbc-pending-photo-"));
  const launch=await launchHeadlessChrome({userDataDir:profile,binary:"/opt/google/chrome/chrome"});
  let browser;
  try {
    let port;for(let i=0;i<100&&!port;i++){try{port=launch.port}catch{await wait(100)}}
    assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;browser=await connect();
    await browser.cmd("Runtime.enable");await browser.cmd("Page.enable");
    await browser.cmd("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await browser.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/`});
    const until=async expression=>{for(let i=0;i<120;i++){if(await browser.evaluate(expression))return;await wait(50)}throw Error("Timed out: "+expression)};
    await until(`!!document.querySelector('[role=alert]')`);
    assert.equal(await browser.evaluate(`[...document.querySelectorAll('button')].find(x=>x.textContent==='Use photo').disabled`),true);
    await browser.evaluate(`[...document.querySelectorAll('button')].find(x=>x.textContent==='Retry photo preview').click()`);
    await until(`document.querySelector('img')?.naturalWidth>0`);
    assert.equal(await browser.evaluate(`[...document.querySelectorAll('button')].find(x=>x.textContent==='Use photo').disabled`),false);
    await browser.evaluate(`window.render('second')`);
    await until(`typeof window.finishSecond==='function'`);
    assert.equal(await browser.evaluate(`[...document.querySelectorAll('button')].find(x=>x.textContent==='Use photo').disabled`),true,"Previous account photo cannot be accepted");
    await browser.evaluate(`window.render('third')`);
    await until(`document.querySelector('img')?.naturalWidth>0`);
    await browser.evaluate(`window.finishSecond(new Response(new Blob(['bad'],{type:'image/png'}),{status:200}))`);
    await wait(100);
    await browser.evaluate(`[...document.querySelectorAll('button')].find(x=>x.textContent==='Use photo').click()`);
    await until(`window.decisions.length===1`);
    assert.deepEqual(await browser.evaluate("window.decisions"),[{token:"third",bookingId:"third-booking",accept:true}]);
    console.log("PASS pending checkout photo: retry, account changes, stale preview and explicit consent.");
  } finally {
    browser?.close();
    await launch.close();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    // Chrome's helper processes can finish writing after its main process exits.
    // Use asynchronous removal so the filesystem and remaining helpers can settle.
    await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:20,retryDelay:150});
  }
})().catch(error=>{console.error(error);process.exitCode=1});
