const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
const result = esbuild.buildSync({
  stdin: {
    contents: `
      import React from 'react';
      import { renderToStaticMarkup } from 'react-dom/server';
      import { ChatBubble } from './src/components/chat/ChatKit';
      import { FormattedChatMessage } from './src/components/chat/FormattedChatMessage';
      import { resolveRentalChatLink } from './src/lib/chatLinks';
      const text = 'Verify [https://verify.didit.me/session/abc]. Pay {https://checkout.stripe.com/c/pay/cs_test_123}. Details https://dbcinemarentals.com/gear/lens(test).';
      export const gaffer = renderToStaticMarkup(<ChatBubble role='assistant' text={text}/>);
      export const rental = renderToStaticMarkup(<FormattedChatMessage text={text} resolveLink={(url, label) => resolveRentalChatLink(url, label)}/>);
    `,
    resolveDir: root,
    loader: "tsx",
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  jsx: "automatic",
  write: false,
  packages: "external",
});
const fixture = new Module(path.join(root, "scripts", "chat-bracketed-links-fixture.cjs"), module);
fixture.filename = path.join(root, "scripts", "chat-bracketed-links-fixture.cjs");
fixture.paths = Module._nodeModulePaths(path.dirname(fixture.filename));
fixture._compile(result.outputFiles[0].text, fixture.filename);
for (const [surface, html] of Object.entries(fixture.exports)) {
  assert.match(html, /href="https:\/\/verify\.didit\.me\/session\/abc"/, `${surface}: closing bracket must not enter the verification URL`);
  assert.match(html, /href="https:\/\/checkout\.stripe\.com\/c\/pay\/cs_test_123"/, `${surface}: closing brace must not enter the payment URL`);
  assert.match(html, /href="(?:https:\/\/dbcinemarentals\.com)?\/gear\/lens\(test\)"/, `${surface}: balanced brackets inside a URL remain intact`);
  assert.match(html, /\]\. Pay \{/);
  assert.match(html, /}\./);
}
console.log("Bracketed chat links pass for Gaffer and rental chat.");
