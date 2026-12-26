const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { launchHeadlessChrome } = require('./lib/headlessChrome.cjs');
const root = path.resolve(__dirname, '..');
const helper = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', helper.slice(0, helper.indexOf('const { ConvexHttpClient')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-how-it-works-'));
  const image = '/images/home/rental-flow-atlas-20261103-fixed.webp';
  const modules = {
    'next/image': `import React from 'react';export default function Image({priority,sizes,...props}){return <img {...props}/>}`,
    'next/link': `import React from 'react';export default function Link(props){return <a {...props}/>}`,
    '@/components/SiteHeader': `export function SiteHeader(){return null}`,
    '@/lib/useHolidayHours': `import { resolveHolidayHours } from '${path.join(root,'src/lib/holidayHours.ts')}';export function useHolidayHours(){return resolveHolidayHours(null)}`,
    '@/lib/currentLegalVersion': `export async function currentLegalVersion(){return '2026-12-v37'}`,
    '@/lib/pageMetadata': `export function publicPageMetadata(){return {}}`,
  };
  const plugin = { name:'how-it-works-fixture', setup(build) {
    build.onResolve({filter:/.*/}, args => modules[args.path] ? {path:args.path,namespace:'fixture'} : undefined);
    build.onLoad({filter:/.*/,namespace:'fixture'}, args => ({loader:'jsx',resolveDir:root,contents:modules[args.path]}));
  }};
  let chrome, browser, server;
  try {
    const entry = path.join(dir,'entry.tsx');
    // The route exports its page as default and returns an asynchronous server result.
    fs.writeFileSync(entry, `import React from 'react';import{createRoot}from'react-dom/client';import Page from '${path.join(root,'src/app/how-it-works/page.tsx')}';Page().then(element=>createRoot(document.getElementById('root')).render(element));`);
    await require('esbuild').build({entryPoints:[entry],outfile:path.join(dir,'bundle.js'),bundle:true,platform:'browser',format:'iife',jsx:'automatic',nodePaths:[path.join(root,'node_modules')],tsconfig:path.join(root,'tsconfig.json'),plugins:[plugin],define:{'process.env.NODE_ENV':'"production"'}});
    const css = await require('postcss')([require('@tailwindcss/postcss')({base:root})]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')});
    server = http.createServer((req,res) => {
      const route = new URL(req.url,'http://fixture.local').pathname;
      if(route==='/bundle.js'){res.setHeader('content-type','application/javascript');return res.end(fs.readFileSync(path.join(dir,'bundle.js')))}
      if(route==='/fixture.css'){res.setHeader('content-type','text/css');return res.end(css.css)}
      if(route===image){res.setHeader('content-type','image/webp');return fs.createReadStream(path.join(root,'public',image)).pipe(res)}
      res.setHeader('content-type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;background:#08080a;color:white;font-family:Arial,sans-serif}</style><div id="root"></div><script>window.process={env:{}};window.__errors=[];window.addEventListener("error",e=>window.__errors.push(e.message));window.addEventListener("unhandledrejection",e=>window.__errors.push(String(e.reason)))</script><script src="/bundle.js"></script>');
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    chrome=await launchHeadlessChrome();process.env.DBC_CDP_URL='http://127.0.0.1:'+chrome.port;
    browser=await connect('about:blank');await browser.cmd('Page.enable');
    for(const width of [320,390,480,768,1024,1440]){
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?width=${width}`});
      for(let i=0;i<100&&!await browser.evaluate(`location.search==='?width=${width}'&&!!document.querySelector('figcaption')`);i++)await wait(50);
      assert(await browser.evaluate(`!!document.querySelector('figcaption')`),`Page mounted: ${JSON.stringify(await browser.evaluate('window.__errors'))}`);
      await browser.evaluate(`document.querySelector('figure').scrollIntoView({block:'center',behavior:'instant'})`);await wait(400);
      const result=await browser.evaluate(`(()=>{const fig=document.querySelector('figure'),caption=fig.querySelector('figcaption'),text=caption.children[0],badge=caption.children[1],rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};return {pageWidth:document.documentElement.scrollWidth,figure:rect(fig),text:rect(text),badge:rect(badge),badgeVisible:getComputedStyle(badge).display!=='none'}})()`);
      assert(result.pageWidth<=width+1,`Page does not overflow at ${width}: ${JSON.stringify(result)}`);
      const {figure:f,text:t,badge:b}=result;
      assert(t.left>=f.left&&t.right<=f.right&&t.top>=f.top&&t.bottom<=f.bottom,`Caption remains in the image at ${width}`);
      if(result.badgeVisible)assert(b.left>=f.left&&b.right<=f.right&&b.top>=f.top&&b.bottom<=f.bottom&&(t.right<=b.left||b.right<=t.left||t.bottom<=b.top||b.bottom<=t.top),`Caption and badge do not overlap at ${width}: ${JSON.stringify(result)}`);
      const shot=await browser.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-how-it-works-caption-${width}.png`,Buffer.from(shot.data,'base64'));
      console.log('PASS how-it-works caption',width,JSON.stringify(result));
    }
  } finally {browser?.close();await chrome?.close();if(server)await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1});
