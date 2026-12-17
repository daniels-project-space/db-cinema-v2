/* Patch only OpenNext's generated Yoga loader to use workerd's compiled WASM module. */
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const packageFile = path.join(root, "node_modules/yoga-layout/package.json");
const metadata = JSON.parse(fs.readFileSync(packageFile, "utf8"));
if (metadata.version !== "3.2.1") throw Error(`Review the Cloudflare PDF adapter for yoga-layout ${metadata.version}`);
const yogaSource = fs.readFileSync(path.join(root, "node_modules/yoga-layout/dist/binaries/yoga-wasm-base64-esm.js"), "utf8");
const wasmMatch = yogaSource.match(/data:application\/octet-stream;base64,([A-Za-z0-9+/=]+)/);
if (!wasmMatch) throw Error("Cloudflare PDF adapter could not find the Yoga binary");
const wasm = Buffer.from(wasmMatch[1], "base64");
if (crypto.createHash("sha256").update(wasm).digest("hex") !== "7ba9c9483c8c38a468e9aef4a95ed72fad8a43594be8e5123eb3bdb6479edf5b") {
  throw Error("Review the Cloudflare PDF adapter: the Yoga binary changed");
}

const directory = path.join(root, ".open-next/server-functions/default");
const handlerFile = path.join(directory, "handler.mjs");
const handler = fs.readFileSync(handlerFile, "utf8");
if (!handler.includes("node_modules/@react-pdf/renderer/lib/react-pdf.js") ||
    handler.includes("node_modules/@react-pdf/renderer/lib/react-pdf.browser.js")) {
  throw Error("Review the Cloudflare PDF adapter: the expected server PDF renderer was not bundled");
}
const marker = 'import __dbcPdfYogaModule from "./dbc-pdf-yoga.wasm";\n';
const loader = /async function ([\w$]+)\(\)\{return ([\w$]+)\(await ([\w$]+)\(\)\)\}(?=var [\w$]+=__esm\(\{"[^"]*node_modules\/yoga-layout\/dist\/src\/load\.js")/g;
const matches = [...handler.matchAll(loader)];
if (matches.length !== 1 || handler.includes(marker)) {
  throw Error("Review the Cloudflare PDF adapter: the generated Yoga loader is missing, duplicated or already patched");
}
const [, name, wrap, load] = matches[0];
const replacement = `async function ${name}(){return ${wrap}(await ${load}({instantiateWasm(imports,receive){const instance=new WebAssembly.Instance(__dbcPdfYogaModule,imports);receive(instance);return instance.exports}}))}`;
const patched = marker + handler.replace(loader, replacement);
fs.writeFileSync(path.join(directory, "dbc-pdf-yoga.wasm"), wasm);
fs.writeFileSync(handlerFile, patched);
console.log("Patched the generated Cloudflare PDF Yoga loader with the version-checked WASM module.");
