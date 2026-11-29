const fs=require("node:fs");
const path=require("node:path");
const assert=require("node:assert/strict");
const ts=require("typescript");
const root=path.resolve(__dirname,"../convex");
let writers=0;
function visitDirectory(dir){
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    if(entry.name==="_generated")continue;
    const file=path.join(dir,entry.name);
    if(entry.isDirectory()){visitDirectory(file);continue;}
    if(!file.endsWith(".ts"))continue;
    const source=ts.createSourceFile(file,fs.readFileSync(file,"utf8"),ts.ScriptTarget.Latest,true);
    function visit(node){
      if(ts.isCallExpression(node)&&ts.isPropertyAccessExpression(node.expression)&&node.expression.name.text==="insert"&&node.arguments[0]?.text==="accounts"){
        writers++;
        const value=node.arguments[1];
        assert(ts.isObjectLiteralExpression(value),`${file}: account insert must expose its normalized-email field`);
        assert(value.properties.some(property=>property.name?.getText(source)==="normalizedEmail"),`${file}: account insert lacks normalized email`);
      }
      ts.forEachChild(node,visit);
    }
    visit(source);
  }
}
visitDirectory(root);
assert.equal(writers,5,"review every account creation path when its count changes");
console.log("PASS all account insert paths write normalized email");
