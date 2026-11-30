const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('esbuild');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const root = path.resolve(__dirname, '..');
(async () => {
  const bundle = await esbuild.build({ entryPoints:[path.join(root,'src/components/admin/AccountDocuments.tsx')], bundle:true, write:false, platform:'node', format:'cjs', jsx:'automatic', external:['react','react/jsx-runtime'], plugins:[{name:'fixture',setup(build){
    build.onResolve({filter:/^(convex\/react|@cvx\/_generated\/api|@\/components\/SmartImage|.*\.module\.css)$/},args=>({path:args.path,namespace:'fixture'}));
    build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'js',contents:args.path==='convex/react'?'export const useQuery=()=>[];export const useMutation=()=>()=>{};':args.path==='@cvx/_generated/api'?'export const api=new Proxy({},{get:()=>new Proxy({},{get:()=>"fixture"})});':args.path==='@/components/SmartImage'?'export const SmartImage=()=>null;':'export default new Proxy({},{get:()=>"fixture"});'}));
  }}] });
  const loaded={exports:{}};new Function('module','exports','require',bundle.outputFiles[0].text)(loaded,loaded.exports,require);
  const render=verified=>renderToStaticMarkup(React.createElement(loaded.exports.AccountDocuments,{token:'admin-fixture',accountId:'account-fixture',customer:{name:'Synthetic renter',email:'fixture@example.invalid',verified}}));
  assert.match(render(true),/Verified customer/);
  const unverified=render(false);assert.match(unverified,/Not currently verified/);assert.doesNotMatch(unverified,/Verification pending/,'A boolean cannot distinguish pending from expired, failed or never started');
  console.log('PASS document profile verification label: boolean states are presented without inventing a pending status. Synthetic data only.');
})().catch(error=>{console.error(error);process.exitCode=1});
