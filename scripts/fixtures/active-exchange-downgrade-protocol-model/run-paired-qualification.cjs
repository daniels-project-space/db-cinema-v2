// Run actual website and candidate Manager handlers in isolated synthetic stores.
// This never patches the shared Manager tree.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../../..');
const baseline=process.env.DBC_MANAGER_BASELINE||'/root/worktrees/dbc-shared-stock-authority-20261108';
const patch=path.join(__dirname,'manager-candidate.patch');
const expected={
 'convex/sharedStockCoordinator.ts':'a8feebfee674239a494b8cadb05083b158c6b2b3b378566cc4cbb916b096e171',
 'convex/http.ts':'45e44db2ec63fbd59dcfab3940b3a2a4e5472fd1da121098861ae075c78fa5c7',
 'convex/sharedStockCoordinator.test.ts':'51c9f0f039a619a038bffb1e80640b22855bef21d27b3b168bcd34c798241640',
 'convex/activeExchangeProposalMirror.ts':'4e1a494d296903eb0de87a7a5ef8b80fad6692570fd15129c77a79d0d9fe44a1',
 'convex/schema.ts':'7cea77f6f5045e2040f871b8c22779a8953ea9a2011b55b1b19f264e71a39312'
};
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function run(command,args,options={}) {
 const result=spawnSync(command,args,{cwd:root,stdio:'inherit',...options});
 if(result.error)throw result.error;
 if(result.status!==0)throw Error(command+' failed with status '+result.status);
}
let temp;
try {
 if(hash(patch)!=='7f8807c68bfb2f98eaee5b6d0e23eb687cc98c4d0ee5632c78ec6659843436b5')throw Error('Candidate patch hash changed');
 for(const [file,sha] of Object.entries(expected))if(hash(path.join(baseline,file))!==sha)throw Error('Manager baseline differs: '+file);
 if(fs.existsSync(path.join(baseline,'convex/lib/activeExchangeDowngradeProof.ts')))throw Error('Manager baseline already contains candidate');
 temp=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-paired-'));
 fs.cpSync(path.join(baseline,'convex'),path.join(temp,'convex'),{recursive:true,filter:source=>{
   const stat=fs.statSync(source);return stat.isDirectory()||/\.(?:ts|js|json)$/.test(source);
 }});
 run('patch',['--batch','--forward','-p1','-i',patch],{cwd:temp});
 run(process.execPath,[path.join(__dirname,'paired-qualification.cjs')],{
   env:{...process.env,DBC_PAIRED_MANAGER_CONVEX:path.join(temp,'convex')}
 });
} catch(error){console.error(error.message);process.exitCode=1;}
finally{if(temp)fs.rmSync(temp,{recursive:true,force:true});}
