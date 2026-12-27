const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');
const esbuild = require('esbuild');
const React = require('react');
const {renderToStaticMarkup} = require('react-dom/server');

(async () => {
  const mocks = new Map([
    ['convex/react', `export const usePaginatedQuery_experimental=()=>({data:globalThis.__chatRows,status:'success',loadMore(){}});export const useQueries=(queries)=>{const current=queries&&queries.current;if(!current)return{};if(current.query==='rentalChat.getConversation')return{current:globalThis.__chatDirect};if(current.query==='rentalChat.unreadBreakdown')return{current:{general:0}};return{current:null};};`],
    ['@cvx/_generated/api', `export const api={rentalChat:{minePage:'rentalChat.minePage',getConversation:'rentalChat.getConversation',unreadBreakdown:'rentalChat.unreadBreakdown'}};`],
    ['./account/AccountProvider', `export const useAccount=()=>({token:'test',me:{_id:'account'}});`],
    ['./rentals/RentalConversation', `import React from 'react';export const RentalConversation=({title})=>React.createElement('p',{'data-testid':'conversation'},title);`],
    ['./rentals/ChatIdentity', `import React from 'react';export const GafferIcon=()=>React.createElement('span');`],
    ['./rentals/RenterRentalTools', `export const RenterRentalTools=()=>null;`],
    ['./SmartImage', `export const SmartImage=()=>null;`],
    ['./rentals/ChatErrorBoundary', `export const ChatErrorBoundary=({children})=>children;`],
    ['@/lib/rentalPresentation', `export const rentalTitle=value=>value;export const rentalDate=()=>'';export const RENTAL_STAGE_LABELS={confirmed:'Confirmed'};`],
    ['../../shared/rentalReadiness', `export const rentalStageLabel=()=> 'Confirmed';`],
  ]);
  const build = await esbuild.build({entryPoints:['src/components/RenterChat.tsx'],bundle:true,write:false,platform:'node',format:'cjs',external:['react','react-dom/server'],loader:{'.css':'empty'},plugins:[{name:'fixture',setup(build){
    build.onResolve({filter:/\.css$/}, () => ({path:'css',namespace:'fixture'}));
    build.onLoad({filter:/^css$/,namespace:'fixture'}, () => ({contents:'export default {};',loader:'js'}));
    build.onResolve({filter:/.*/}, args => mocks.has(args.path) ? {path:args.path,namespace:'fixture'} : null);
    build.onLoad({filter:/.*/,namespace:'fixture'}, args => ({contents:mocks.get(args.path),loader:'jsx'}));
  }}]});
  const mod = new Module(path.resolve('scripts/.renter-chat-test.cjs'), module);
  mod.filename = path.resolve('scripts/.renter-chat-test.cjs');
  mod.paths = module.paths;
  mod._compile(build.outputFiles[0].text, mod.filename);
  const {RenterChat} = mod.exports;
  global.__chatRows = [];
  global.__chatDirect = null;
  const unavailable = renderToStaticMarkup(React.createElement(RenterChat,{focusBookingId:'foreign-or-invalid'}));
  assert.match(unavailable,/isn’t available to this account/);
  assert.match(unavailable,/Sign in with your checkout email/);
  assert.match(unavailable,/Open account support/);
  assert.doesNotMatch(unavailable,/data-testid="conversation"/, 'Unavailable links do not silently open a different conversation');
  global.__chatDirect = {_id:'bookings-owned',status:'confirmed',items:[{title:'Owned camera'}]};
  const owned = renderToStaticMarkup(React.createElement(RenterChat,{focusBookingId:'bookings-owned'}));
  assert.match(owned,/data-testid="conversation">Owned camera/,'An owned booking outside the first page opens the exact rental');
  console.log('PASS renter deep-link presentation: unavailable account guidance and exact owned booking.');
})().catch(error => {console.error(error);process.exitCode=1;});
