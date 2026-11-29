const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const fixture = path.join(__dirname, 'test-checkout-visual-browser.cjs');
let source = fs.readFileSync(fixture, 'utf8');
function replace(before, after) { if (!source.includes(before)) throw Error(`Checkout fixture changed: ${before}`); source = source.replace(before, after); }
replace('@/components/cart/ReplacementSets":`export function ReplacementSets({item}){return <div data-testid="replacement-group">{item.title}</div>}`', '@/components/cart/ReplacementSets":`export {ReplacementSets} from "@actual/replacement"`');
replace('@/components/SmartImage":`export function SmartImage({src,alt,...props}){return <img src={src} alt={alt} {...props}/ >}`'.replace('/ >','/>'), '@/components/SmartImage":`export {SmartImage} from "@actual/smart-image"`');
replace("build.onResolve({filter:/^@actual\\/checkout-status$/}", "build.onResolve({filter:/^@actual\\/replacement$/},()=>({path:path.join(root,'src/components/cart/ReplacementSets.tsx')}));\n  build.onResolve({filter:/^@actual\\/smart-image$/},()=>({path:path.join(root,'src/components/SmartImage.tsx')}));\n  build.onResolve({filter:/^@actual\\/checkout-status$/}");
replace('query:async()=>null', 'query:async(ref,args)=>window.__query(ref,args)');
replace(':[{...item},{...lens}];window.__cartLines', ':[{...item},{...item,key:"duplicate-camera"}];window.__cartLines');
replace('lineAvailability:items.map(()=>({ok:!unavailable}))', 'lineAvailability:items.map((_,index)=>({ok:index===0}))');
replace("window.__query=(ref,args)=>ref==='settings.get'?", "window.__query=(ref,args)=>ref==='cartReplacements.sets'?{status:'ready',keys:window.__cartLines.map(line=>line.key),requested:2,originalTotal:400,options:[{id:'alternative',total:410,items:[{listingId:'alternative',slug:'alternative',title:'Replacement camera',heroImage:null,days:2,perDay:205,total:410,deposit:0}]}],singles:[]}:ref==='settings.get'?");
const ready = "  await until(`!!document.querySelector('[data-testid=\"checkout-pay-button\"]')`,'Checkout page renders');";
replace(ready, `  await browser.cmd('Page.navigate',{url:\`http://127.0.0.1:\${server.address().port}/checkout\`});\n` + ready + `
  await until(\`!!document.querySelector('#checkout-unavailable-alternatives button.btn-primary')\`,'A later unavailable duplicate still renders the group leader replacement');
  assert.equal(await browser.evaluate(\`document.querySelectorAll('#checkout-unavailable-alternatives section[aria-busy]').length\`),1,'One quantity-aware panel covers the duplicate group');
  assert.equal(await browser.evaluate(\`document.querySelector('[data-testid="checkout-pay-button"]').disabled\`),true,'The unconfirmed replacement does not bypass checkout stock validation');
  for (const device of [{name:'mobile',width:390,height:844,mobile:true},{name:'desktop',width:1440,height:1000,mobile:false}]) {
    await browser.cmd('Emulation.setDeviceMetricsOverride',{...device,deviceScaleFactor:1});
    await browser.evaluate(\`document.querySelector('#checkout-unavailable-alternatives').scrollIntoView({block:'start',behavior:'instant'})\`);await wait(200);
    const view=await browser.evaluate(\`(()=>{const panel=document.querySelector('#checkout-unavailable-alternatives'),r=panel.getBoundingClientRect();return {path:location.pathname,title:document.title,heading:panel.textContent,rect:r.toJSON(),display:getComputedStyle(panel).display,visibility:getComputedStyle(panel).visibility,font:getComputedStyle(panel).fontFamily,width:innerWidth,scrollWidth:document.documentElement.scrollWidth}})()\`);
    assert.equal(view.path,'/checkout');assert.match(view.heading,/Alternatives for/);assert.notEqual(view.display,'none');assert.equal(view.visibility,'visible');assert.match(view.font,/Arial/i,'Synthetic fixture font is present, not the production font');assert(view.rect.width>0&&view.rect.height>0&&view.rect.top<device.height&&view.rect.bottom>0,JSON.stringify(view));assert(view.scrollWidth<=view.width,JSON.stringify(view));
    const duplicateShot=await browser.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-checkout-duplicate-replacement-'+device.name+'.png',Buffer.from(duplicateShot.data,'base64'));
  }
  console.log('PASS checkout renders replacement choices when only a later duplicate line is unavailable');
  return;
`);
const testModule = new Module(fixture, module);
testModule.filename = fixture;
testModule.paths = Module._nodeModulePaths(path.dirname(fixture));
testModule._compile(source, fixture);
