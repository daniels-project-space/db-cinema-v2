const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { load: loadProjectModule } = require("./lib/rentalTestHarness.cjs");
const chatLinks = loadProjectModule("src/lib/chatLinks.ts");
const supportActions = loadProjectModule("shared/gafferSupportActions.ts");
const chatMessageDiagnostics = loadProjectModule("shared/chatMessageDiagnostics.ts");

for (const [path, label] of [
  ["/gear", "Browse equipment"],
  ["/gear/sony-fx3", "View equipment"],
  ["/cart", "View your basket"],
  ["/cart/quote/example", "View your quoted basket"],
  ["/checkout", "Continue checkout"],
  ["/account", "Open your account"],
  ["/account/verification/booking123", "Continue verification"],
  ["/legal/delivery-disclaimer", "Read delivery terms"],
]) {
  assert.equal(chatLinks.resolveRentalChatLink(path)?.label, label, `Bare ${path} explains its destination`);
}
assert.equal(chatLinks.resolveRentalChatLink("/gear/sony-fx3", "See the FX3")?.label, "See the FX3", "A meaningful supplied action label is preserved");
assert.equal(chatLinks.resolveRentalChatLink("https://verify.didit.me/session/abc")?.ariaLabel, "Continue verification (opens in a new tab)", "Screen readers hear the visible verification action and its new-tab behaviour");
assert.equal(chatLinks.resolveRentalChatLink("https://maps.google.com/maps?q=London", "View pickup map")?.ariaLabel, "View pickup map (opens in a new tab)", "Custom action labels stay understandable when opening a new tab");

const duplicateEmailMessage = "Contact email: dbcinemarentals@gmail.com.\n\n[Email the team](mailto:dbcinemarentals@gmail.com)";
assert.equal(chatLinks.removeRedundantBusinessEmailLines(duplicateEmailMessage, "dbcinemarentals@gmail.com"), "\n[Email the team](mailto:dbcinemarentals@gmail.com)",
  "rental chat keeps one clear email button instead of an orphaned duplicate contact label");
assert.equal(chatLinks.removeRedundantBusinessEmailLines("Contact email: dbcinemarentals@gmail.com", "dbcinemarentals@gmail.com"), "Contact email: dbcinemarentals@gmail.com",
  "an email address stays visible when the message has no explicit email action");
assert.equal(chatLinks.removeRedundantBusinessEmailLines("dbcinemarentals@gmailXcom\n[Email](mailto:dbcinemarentals@gmail.com)", "dbcinemarentals@gmail.com"), "dbcinemarentals@gmailXcom\n[Email](mailto:dbcinemarentals@gmail.com)",
  "a similar but different address is never removed as a duplicate");
assert.equal(chatLinks.removeRedundantBusinessEmailLines("Contact: dbcinemarentals@gmail.com\n[Email](mailto:dbcinemarentals@gmail.com)", "dbcinemarentals@gmail.com"), "[Email](mailto:dbcinemarentals@gmail.com)",
  "a contact-labelled standalone address is removed only when the actual email action exists");
assert.equal(chatLinks.removeRedundantBusinessEmailLines("dbcinemarentals@gmail.com\n[Email](mailto:dbcinemarentals@gmail.com.evil)", "dbcinemarentals@gmail.com"), "dbcinemarentals@gmail.com\n[Email](mailto:dbcinemarentals@gmail.com.evil)",
  "an unapproved lookalike mailto cannot hide the legitimate contact address");

const root = path.resolve(__dirname, "..");
const compilerOptions = {
  module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2020,
  jsx: ts.JsxEmit.ReactJSX,
  esModuleInterop: true,
};
const jsx = (type, props, key) => ({ type, props: props ?? {}, key });
const emailLink = ({ label, className, ariaLabel }) => jsx("a", { href: "mailto:info@dbcinemarentals.com", className, "aria-label": ariaLabel, children: label });
const formatterSource = ts.transpileModule(fs.readFileSync(path.join(root, "src/components/chat/FormattedChatMessage.tsx"), "utf8"), {
  compilerOptions,
}).outputText;
const formatterMod = { exports: {} };
const loadFormatter = (name) => {
  if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: Symbol("Fragment") };
  if (name === "@/components/EmailLink") return { EmailLink: emailLink };
  if (name === "@/lib/chatLinks") return chatLinks;
  if (name === "../../../shared/chatMessageDiagnostics") return chatMessageDiagnostics;
  throw new Error(`Unexpected formatter import: ${name}`);
};
new Function("require", "module", "exports", formatterSource)(loadFormatter, formatterMod, formatterMod.exports);

const sourcePath = path.join(root, "src/components/chat/ChatKit.tsx");
const source = ts.transpileModule(fs.readFileSync(sourcePath, "utf8"), {
  compilerOptions,
}).outputText;
const mod = { exports: {} };
const load = (name) => {
  if (name === "react") return { useEffect() {}, useState(value) { return [value, () => {}]; } };
  if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: Symbol("Fragment") };
  if (name === "./BotAvatar") return { BotAvatarBadge() {} };
  if (name === "@/lib/site") return { CONTACT_EMAIL: "dbcinemarentals@gmail.com" };
  if (name === "@/lib/chatLinks") return chatLinks;
  if (name === "./FormattedChatMessage") return formatterMod.exports;
  throw new Error(`Unexpected import: ${name}`);
};
new Function("require", "module", "exports", source)(load, mod, mod.exports);

function anchors(node, result = []) {
  if (Array.isArray(node)) node.forEach((item) => anchors(item, result));
  else if (node && typeof node === "object") {
    if (typeof node.type === "function") return anchors(node.type(node.props), result);
    if (node.type === "a") result.push(node);
    anchors(node.props?.children, result);
  }
  return result;
}
function textOf(node) {
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (typeof node.type === "function") return textOf(node.type(node.props));
  return textOf(node.props?.children);
}

const { ChatBubble, hasChatContactAction } = mod.exports;
assert.equal(supportActions.renterExplicitlyRequestedSupport("How can I email the team?"), true,
  "an explicit request for the contact channel is eligible");
assert.equal(supportActions.renterExplicitlyRequestedSupport("I don't need a human; what is the hire price?"), false,
  "a negated human mention is not mistaken for a support request");
assert.equal(supportActions.renterExplicitlyRequestedSupport("Could you email the team?"), true,
  "a direct request for the team to contact the renter is recognized");
assert.equal(supportActions.renterExplicitlyRequestedSupport("Could you recommend a camera?"), false,
  "ordinary gear questions are not mistaken for contact requests");
for (const text of ["Could you message me the price?", "Please email me the quote.", "Can you call this lens a wide angle?", "Can you call Leo lights LED fixtures?"]) {
  assert.equal(supportActions.renterExplicitlyRequestedSupport(text), false, `${text} is not a request for human support`);
}
assert.equal(supportActions.renterExplicitlyRequestedSupport("Could you connect me with a person?"), true,
  "a direct request to be connected with a person is recognized");
for (const text of ["I don't want to talk to a person", "You can talk to a human if needed"]) {
  assert.equal(supportActions.renterExplicitlyRequestedSupport(text), false, text);
}
for (const text of ["I'd like to speak with a person", "I don't need a callback and I want to talk to a person"]) {
  assert.equal(supportActions.renterExplicitlyRequestedSupport(text), true, text);
}
assert.equal(supportActions.mayOfferGafferSupportActions({ latestCustomerMessage: "Thanks, that answers my question.", humanRequested: false, resolvedInquiry: true, asksDates: false, asksTimes: false, hasQuote: false }), false,
  "a solved, ordinary question does not receive an unsolicited contact action");
assert.equal(supportActions.mayOfferGafferSupportActions({ latestCustomerMessage: "Can you recommend a camera?", humanRequested: false, resolvedInquiry: false, asksDates: true, asksTimes: false, hasQuote: false }), false,
  "missing booking dates prompt a clarifying question rather than a support handoff");
assert.equal(supportActions.mayOfferGafferSupportActions({ latestCustomerMessage: "Can you recommend a camera?", humanRequested: false, resolvedInquiry: false, asksDates: false, asksTimes: false, hasQuote: false }), true,
  "an unresolved answer may offer the support route");
assert.equal(supportActions.mayOfferGafferSupportActions({ latestCustomerMessage: "Could you email the team?", humanRequested: false, resolvedInquiry: true, asksDates: false, asksTimes: false, hasQuote: false }), true,
  "an explicit customer request may offer contact even when the factual question was answered");
assert.equal(supportActions.mayOfferGafferSupportActions({ latestCustomerMessage: "That sounds good, thank you.", humanRequested: false, resolvedInquiry: true, asksDates: false, asksTimes: false, hasQuote: false }), false,
  "eligibility uses the actual renter message, not a model-generated support-request classification");
const gatedAnswer = supportActions.suppressIneligibleGafferSupportActions("The studio opens at 9am. [Open contact form](https://dbcinemarentals.com/contact) or email dbcinemarentals@gmail.com", false);
const repeatedSuppressed = supportActions.suppressIneligibleGafferSupportActions("The rate is £30. Contact us at https://dbcinemarentals.com/contact\n\nhttps://dbcinemarentals.com/contact", false);
assert.equal(repeatedSuppressed, "The rate is £30.", "Suppression removes repeated support links across separate paragraphs while preserving the answer");
const mixedSupport = "The rate is £30. Contact us at https://dbcinemarentals.com/contact\n\n[Email the team](mailto:info@dbcinemarentals.com)\n\nPickup is in Trafalgar Square.";
assert.equal(supportActions.suppressIneligibleGafferSupportActions(mixedSupport, false), "The rate is £30.\n\nPickup is in Trafalgar Square.", "Repeated different support channels are removed without losing other paragraphs");
assert.equal(supportActions.suppressIneligibleGafferSupportActions(mixedSupport, true), mixedSupport, "An eligible human-support request keeps all supplied actions");
assert.equal(gatedAnswer, "The studio opens at 9am.", "the support CTA is removed while preserving the answered content");
assert.equal(supportActions.suppressIneligibleGafferSupportActions("I can help check that.\n\nhttps://www.dbcinemarentals.com/contact/?source=chat", false), "I can help check that.",
  "www/query aliases and bare contact URLs are removed from an otherwise resolved answer");
assert.equal(supportActions.suppressIneligibleGafferSupportActions("Email dbcinemarentals@gmail.com", false), "I can help with equipment, rental dates, availability and booking questions. What would you like to know?",
  "a bare business email is not leaked as an unsolicited support channel");
assert.equal(supportActions.suppressIneligibleGafferSupportActions("[Email the team](mailto:dbcinemarentals@gmail.com)", true), "[Email the team](mailto:dbcinemarentals@gmail.com)",
  "eligible email actions retain the canonical business mailbox");
const contact = anchors(ChatBubble({ role: "assistant", text: "Need us? [Open contact form](https://dbcinemarentals.com/contact)" }))[0];
assert.equal(contact.props.href, "/contact", "the contact CTA uses the site route");
assert.match(contact.props.className, /inline-flex/, "the contact route is visibly button-like");
assert.equal(contact.props.target, undefined, "the internal contact form opens in the current tab");
const relativeContact = anchors(ChatBubble({ role: "assistant", text: "[Open contact form](/contact)" }))[0];
assert.equal(relativeContact.props.href, "/contact", "a root-relative contact action is recognized and normalized to the site route");
assert.equal(relativeContact.props.target, undefined, "a root-relative internal contact action stays in the current tab");
const urgentContact = anchors(ChatBubble({ role: "assistant", text: "If anyone is in immediate danger, call 999 immediately. Please [contact the team](/contact) so they can review this. Nothing has been charged or changed." }))[0];
assert.equal(urgentContact.props.href, "/contact", "urgent public guidance includes a working internal contact action");
assert.match(urgentContact.props.className, /inline-flex/, "the urgent contact action renders as a button");

const pastedContact = anchors(ChatBubble({ role: "assistant", text: "You can also reach us at https://dbcinemarentals.com/contact." }))[0];
assert.equal(pastedContact.props.href, "/contact", "a pasted contact URL becomes an internal action");
assert.equal(textOf(pastedContact.props.children), "Open contact form", "the pasted URL is replaced with a clear action label");
const wwwContact = anchors(ChatBubble({ role: "assistant", text: "https://www.dbcinemarentals.com/contact/" }))[0];
assert.equal(mod.exports.hasChatContactAction("https://www.dbcinemarentals.com./contact"), true, "Trailing-dot contact aliases count as existing support actions");
assert.equal(wwwContact.props.href, "/contact", "the www contact URL also stays inside the site");

const email = anchors(ChatBubble({ role: "assistant", text: "[Email the team](mailto:dbcinemarentals@gmail.com)" }))[0];
assert.equal(email.props.href, "mailto:info@dbcinemarentals.com", "historical mailto links use the current support mailbox");
assert.equal(email.props.target, undefined, "the mailto link uses the browser's configured mail handler without opening a blank tab");
assert.equal(email.props["aria-label"], "Email the team", "the email action has a clear accessible name");
assert.match(email.props.className, /underline/, "the email action is a compact, visibly identifiable text link");
assert.doesNotMatch(email.props.className, /inline-flex/, "the compact email link does not use the larger contact-button styling");

const pastedEmail = anchors(ChatBubble({ role: "assistant", text: "Email dbcinemarentals@gmail.com" }))[0];
assert.equal(pastedEmail.props.href, "mailto:info@dbcinemarentals.com", "a legacy pasted support address routes to the current mailbox");
assert.equal(textOf(pastedEmail.props.children), "Email the team");
const repeatedStandaloneEmail = ChatBubble({ role: "assistant", text: "Contact: dbcinemarentals@gmail.com.\n[Email the team](mailto:dbcinemarentals@gmail.com)" });
assert.equal((textOf(repeatedStandaloneEmail).match(/Email the team/g) || []).length, 1, "A redundant standalone email action does not leave an unclickable duplicate label");
const duplicateContactActions = anchors(ChatBubble({ role: "assistant", text: "[Contact](https://dbcinemarentals.com/contact) or use [this contact form](https://dbcinemarentals.com/contact)." }));
assert.equal(duplicateContactActions.filter(anchor => anchor.props.href === "/contact").length, 1, "Repeated URLs create only one clickable action in the same message");
assert.doesNotMatch(textOf(ChatBubble({ role: "assistant", text: "[Contact](https://dbcinemarentals.com/contact) or use [this contact form](https://dbcinemarentals.com/contact)." })), /this contact form|\bor\b/, "Repeated contact actions and their connector are removed together");
const duplicateContactAliases = anchors(ChatBubble({ role: "assistant", text: "[Contact](https://dbcinemarentals.com/contact) or [open support](https://www.dbcinemarentals.com/contact/?from=chat)" }));
assert.equal(duplicateContactAliases.filter(anchor => anchor.props.href === "/contact").length, 1, "www, trailing-slash and query aliases collapse to one contact action");
assert.doesNotMatch(textOf(ChatBubble({ role: "assistant", text: "[Contact](https://dbcinemarentals.com/contact) or [open support](https://www.dbcinemarentals.com/contact/?from=chat)" })), /open support|\bor\b/, "The alias does not leave a second unclickable action label");
const repeatedContactParagraphs = ChatBubble({ role: "assistant", text: "[Open contact form](https://dbcinemarentals.com/contact)\n\n[Contact us](https://www.dbcinemarentals.com/contact/?source=chat)" });
assert.equal(anchors(repeatedContactParagraphs).filter(anchor => anchor.props.href === "/contact").length, 1, "Repeated contact actions across paragraphs still render as a single CTA");
assert.doesNotMatch(textOf(repeatedContactParagraphs), /Contact us/, "Deduplicating an action on a later line does not leave a second unclickable CTA label");
function elements(node, type, result = []) {
  if (Array.isArray(node)) node.forEach(item => elements(item, type, result));
  else if (node && typeof node === "object") {
    if (typeof node.type === "function") return elements(node.type(node.props), type, result);
    if (node.type === type) result.push(node);
    elements(node.props?.children, type, result);
  }
  return result;
}
for (const tone of ["gaffer", "rental"]) {
  const render = text => formatterMod.exports.FormattedChatMessage({ text, resolveLink: (raw, label) => chatLinks.resolveRentalChatLink(raw, label), tone });
  const emphasis = render("Please *confirm the pickup time* before you arrive.");
  assert.equal(elements(emphasis, "em").length, 1, `${tone}: emphasis renders without raw Markdown`);
  assert.match(textOf(emphasis), /Please confirm the pickup time before you arrive\./, `${tone}: emphasized text stays readable`);
  assert.match(textOf(render("3 * 4 * 5")), /3 \* 4 \* 5/, `${tone}: multiplication is not treated as emphasis`);
  const rates = render("The rate is £30 /day, available 24 /7.");
  assert.equal(anchors(rates).length, 0, `${tone}: rates and ratios are not mistaken for internal links`);
  assert.match(textOf(rates), /£30 \/day, available 24 \/7\./, `${tone}: rates and ratios remain readable`);
  const decimalRates = render("Hire is £50.00 /day, £280 /week and £1,200 /month.");
  assert.equal(anchors(decimalRates).length, 0, `${tone}: spaced monetary rates are not links`);
  assert.match(textOf(decimalRates), /£50\.00 \/day, £280 \/week and £1,200 \/month\./, `${tone}: decimal and grouped prices stay readable`);
  const combinedRate = render("This package costs £50 /day/person.");
  assert.equal(anchors(combinedRate).length, 0, `${tone}: combined rate units are not links`);
  assert.match(textOf(combinedRate), /£50 \/day\/person\./, `${tone}: combined rate units stay readable`);
  const compactRates = render("The rate is £48/day or £280/week, available 24/7.");
  assert.equal(anchors(compactRates).length, 0, `${tone}: compact rates are not links`);
  assert.match(textOf(compactRates), /£48\/day or £280\/week, available 24\/7\./, `${tone}: compact rates stay readable`);
  const ratios = render("Use an aperture of f /2.8 and a 1 /2.5 crop.");
  assert.match(textOf(ratios), /f \/2\.8 and a 1 \/2\.5 crop\./, `${tone}: aperture and decimal ratios remain readable`);
  const explicit = render("[Day guide](/day)\n/gear");
  assert.equal(anchors(explicit).length, 2, `${tone}: explicit and standalone approved routes remain actionable`);
  assert.equal(anchors(render("[Lens details](/2.8)\n/2.5")).length, 2, `${tone}: explicit decimal paths stay actionable`);
  const unsafeAfterRate = render("£30 [unsafe](javascript:alert(1))");
  assert.equal(anchors(unsafeAfterRate).length, 0, `${tone}: rate handling never authorizes unsafe links`);
  const repeatedInProse = render("[FX3 details](/gear/fx3)\n\nFor more details, see [the FX3 listing](/gear/fx3).");
  assert.equal(anchors(repeatedInProse).length, 1, `${tone}: a repeated action is shown only once`);
  assert.match(textOf(repeatedInProse), /For more details, see the FX3 listing\./, `${tone}: duplicate suppression keeps meaningful sentence text`);
  const mixedList = render("- [Contact](https://dbcinemarentals.com/contact)\n- [Contact us](https://dbcinemarentals.com/contact)\n- Keep this detail");
  assert.equal(elements(mixedList, "li").length, 2, `${tone}: duplicate-only actions do not leave empty list rows`);
  assert.match(textOf(mixedList), /Keep this detail/, `${tone}: removing a duplicate preserves real list content`);
  const emptyList = render("[Contact](https://dbcinemarentals.com/contact)\n\n- [Contact us](https://dbcinemarentals.com/contact)");
  assert.equal(elements(emptyList, "ul").length, 0, `${tone}: a list containing only duplicate actions is omitted`);
}
const manyLinks = Array.from({ length: 6 }, (_, index) => `[Listing ${index + 1}](https://dbcinemarentals.com/gear/item-${index + 1})`).join("\n") + "\n[Continue verification](https://verify.didit.me/session/last)";
for (const tone of ["gaffer", "rental"]) {
  const rendered = formatterMod.exports.FormattedChatMessage({ text: manyLinks, resolveLink: (raw, label) => chatLinks.resolveRentalChatLink(raw, label), tone });
  assert.equal(anchors(rendered).length, 7, `${tone} preserves every distinct approved action`);
  assert(anchors(rendered).some(anchor => anchor.props.href === "https://verify.didit.me/session/last"), `${tone} does not silently hide a later verification action`);
}
for (const tone of ["gaffer", "rental"]) {
  const rendered = formatterMod.exports.FormattedChatMessage({ text: "[View the kit](https://dbcinemarentals.com/gear/lens(test))", resolveLink: (raw, label) => chatLinks.resolveRentalChatLink(raw, label), tone });
  assert.equal(anchors(rendered)[0]?.props.href, "https://dbcinemarentals.com/gear/lens(test)", `${tone} preserves balanced parentheses in Markdown action destinations`);
  assert.doesNotMatch(textOf(rendered), /\)$/, `${tone} does not leave a stray Markdown closing parenthesis`);
}
assert.equal(hasChatContactAction("Need help? https://dbcinemarentals.com/contact"), true);
assert.equal(hasChatContactAction("Need help? https://dbcinemarentals.com/contactevil"), false, "A non-contact path is not treated as the contact action");
assert.equal(hasChatContactAction("Need help? https://dbcinemarentals.com/contact/other"), false, "Nested paths are not treated as the contact page");
assert.equal(hasChatContactAction("Need help? https://dbcinemarentals.com/contact.html"), false, "A different file is not treated as the contact page");
assert.equal(hasChatContactAction("Need help? https://dbcinemarentals.com.evil.example/contact"), false, "A lookalike host is not treated as the contact page");
assert.equal(hasChatContactAction("Need help? https://dbcinemarentals.com/contact/."), true, "A trailing slash and sentence punctuation are recognized");
assert.equal(hasChatContactAction("[Open contact form](https://dbcinemarentals.com/contact/?source=chat)"), true, "An actual contact page with a query remains recognized");
assert.equal(hasChatContactAction("You can also email dbcinemarentals@gmail.com"), true);
assert.equal(hasChatContactAction("The retired inbox was bookings@dbcinemarentals.com"), false);
assert.equal(hasChatContactAction("A normal rental answer with no contact handoff"), false);

assert.equal(anchors(ChatBubble({ role: "assistant", text: "[Email](mailto:someone-else@example.com)" })).some(anchor => anchor.props.href.startsWith("mailto:")), false,
  "unapproved mailboxes never become clickable chat actions");
assert.equal(anchors(ChatBubble({ role: "assistant", text: "[Old inbox](mailto:bookings@dbcinemarentals.com)" })).some(anchor => anchor.props.href.startsWith("mailto:")), false,
  "the retired bookings mailbox never becomes a clickable chat action");
const external = anchors(ChatBubble({ role: "assistant", text: "[Continue verification](https://verify.didit.me/session/abc)" }))[0];
assert.equal(external.props.href, "https://verify.didit.me/session/abc", "approved provider links remain available");
assert.equal(external.props.target, "_blank");
assert.equal(external.props.rel, "noopener noreferrer", "external provider actions cannot access the opener");
const mapAction = anchors(ChatBubble({ role: "assistant", text: "https://www.google.com/maps/search/Trafalgar+Square" }))[0];
assert.equal(mapAction.props.href, "https://www.google.com/maps/search/Trafalgar+Square");
assert.equal(textOf(mapAction), "Open map", "Google Maps links are labelled as map actions instead of raw addresses");
assert.equal(anchors(ChatBubble({ role: "assistant", text: "[Admin](https://dbcinemarentals.com/admin) [API](https://dbcinemarentals.com/api/account)" })).every(anchor => anchor.props.href === "/contact"), true,
  "Gaffer never offers customer chat links to admin or API routes");
for (const route of ["/%61dmin", "/admin%2Fsettings", "/%2561dmin", "/%61pi/account", "/account%2F..%2Fapi%2Faccount", "/%5cadmin", "/admin%3Fsection=customers", "/api%23fragment"]) {
  assert.equal(chatLinks.resolveRentalChatLink(route), null, `encoded restricted route ${route} is not offered to renters`);
  assert.equal(anchors(ChatBubble({ role: "assistant", text: `[Restricted](https://dbcinemarentals.com${route})` })).every(anchor => anchor.props.href === "/contact"), true, `Gaffer also rejects encoded restricted route ${route}`);
}
assert.equal(chatLinks.resolveRentalChatLink("/%61dmin", undefined, { allowAdminNavigation: true })?.href, "https://dbcinemarentals.com/%61dmin", "admins can still navigate to admin routes");
assert.equal(chatLinks.resolveRentalChatLink("/%61pi/account", undefined, { allowAdminNavigation: true }), null, "API links are not offered even in admin navigation");
for (const path of ["/admin", "/%61dmin", "/api/account"]) {
  assert.equal(chatLinks.resolveRentalChatLink(`https://dbcinemarentals.com.${path}`), null, "A trailing-dot first-party hostname cannot bypass customer route restrictions");
  assert.equal(chatLinks.resolveRentalChatLink(`https://www.dbcinemarentals.com.${path}`), null, "The www trailing-dot alias cannot bypass customer route restrictions");
  assert.equal(anchors(ChatBubble({ role: "assistant", text: `[Restricted](https://dbcinemarentals.com.${path})` })).every(anchor => anchor.props.href === "/contact"), true, "Gaffer also rejects restricted trailing-dot routes");
}
assert.equal(chatLinks.resolveRentalChatLink("https://dbcinemarentals.com./contact")?.openInNewTab, false, "A first-party alias remains an internal contact action");
assert.equal(chatLinks.resolveRentalChatLink("https://dbcinemarentals.com./contact")?.href, "https://dbcinemarentals.com/contact", "The internal link uses the canonical host");
assert.equal(anchors(ChatBubble({ role: "assistant", text: "[Contact](https://dbcinemarentals.com/contact) [Contact again](https://www.dbcinemarentals.com./contact)" })).length, 1, "Trailing-dot contact aliases do not create duplicate actions");
assert.ok(chatLinks.resolveRentalChatLink("/gear/caf%C3%A9"), "legitimate encoded first-party listing paths remain available");
assert.equal(anchors(ChatBubble({ role: "assistant", text: "[Form Seven](https://form7.net)" })).every(anchor => anchor.props.href === "/contact"), true,
  "unapproved external destinations never become clickable chat links");
assert.doesNotMatch(textOf(ChatBubble({ role: "assistant", text: "[Form Seven](https://form7.net)" })), /Form Seven|unavailable/,
  "Gaffer omits an unsupported standalone action rather than presenting a broken control");
assert.doesNotMatch(textOf(ChatBubble({ role: "assistant", text: "https://form7.net/private/path" })), /Link unavailable|form7\.net/,
  "a rejected bare action does not leak a debug-like placeholder or raw target into Gaffer's message");
assert.doesNotMatch(textOf(ChatBubble({ role: "assistant", text: "javascript:alert(1) //evil.example/path" })), /Link unavailable|javascript:|evil\.example/,
  "unsafe schemes and protocol-relative URLs do not become debug-like Gaffer text");

const renterUnavailable = formatterMod.exports.FormattedChatMessage({
  text: "[Form Seven](https://form7.net)",
  tone: "rental",
  resolveLink: (raw, label) => chatLinks.resolveRentalChatLink(raw, label),
});
assert.doesNotMatch(textOf(renterUnavailable), /Form Seven|unavailable/,
  "rental conversations omit unsupported standalone actions without exposing diagnostic placeholders");

const routeDiagnostics = [
  "Customer-provided path: Link unavailable",
  "Customer-provided endpoint: Link unavailable",
  "Admin route - unavailable",
  "API route: Link unavailable",
  "Other site · unavailable",
  "Link unavailable",
].join("\n");
const renterRouteRecovery = formatterMod.exports.FormattedChatMessage({
  text: routeDiagnostics,
  tone: "rental",
  resolveLink: (raw, label) => chatLinks.resolveRentalChatLink(raw, label),
});
assert.match(textOf(renterRouteRecovery), /I couldn’t open that link\. Tell me what you need here/,
  "a diagnostics-only renter message gets a concise recovery instead of an empty bubble");
assert.doesNotMatch(textOf(renterRouteRecovery), /Customer-provided|Admin route|API route|Other site|Link unavailable/,
  "internal routing details stay out of renter chat copy");
assert.equal(anchors(renterRouteRecovery).filter(anchor => anchor.props.href === "/contact").length, 1,
  "the diagnostics recovery keeps one working contact action");
const adminRouteDiagnostics = formatterMod.exports.FormattedChatMessage({
  text: routeDiagnostics,
  tone: "rental",
  suppressInternalRouteDiagnostics: false,
  resolveLink: (raw, label) => chatLinks.resolveRentalChatLink(raw, label),
});
assert.match(textOf(adminRouteDiagnostics), /Customer-provided path: Link unavailable/,
  "the authorized admin renderer can retain the internal diagnostic for investigation");

const formattedMessage = ChatBubble({ role: "assistant", text: "**Quick answer**\n\nA separate paragraph.\nSecond line.\n\n- FX3 body\n- 24–70mm lens\n\n1. Check dates\n2. Add your kit" });
function nodesOfType(node, type, result = []) {
  if (Array.isArray(node)) node.forEach((item) => nodesOfType(item, type, result));
  else if (node && typeof node === "object") {
    if (typeof node.type === "function") return nodesOfType(node.type(node.props), type, result);
    if (node.type === type) result.push(node);
    nodesOfType(node.props?.children, type, result);
  }
  return result;
}
assert.equal(nodesOfType(repeatedContactParagraphs, "p").length, 1, "Removing a repeated CTA also removes its empty paragraph and the resulting vertical gap");
assert.equal(nodesOfType(formattedMessage, "p").length, 2, "blank lines produce distinct readable paragraphs");
assert.equal(nodesOfType(formattedMessage, "ul").length, 1, "unordered gear lists use semantic lists");
assert.equal(nodesOfType(formattedMessage, "ol").length, 1, "numbered steps use semantic lists");
assert.equal(nodesOfType(formattedMessage, "strong").length, 1, "Gaffer emphasis is rendered as real bold text");
const priceMessage = ChatBubble({ role: "assistant", text: "**Total: £1,240.00**. Delivery is £18.50.\n\nThe exceptional fixture value is $12345678901234567890." });
assert(nodesOfType(priceMessage, "div").some(node => /overflow-wrap:anywhere/.test(node.props.className ?? "")), "Long tokens can wrap inside the shared message formatter");
assert.match(textOf(priceMessage), /£1,240\.00.*£18\.50/, "Prices stay legible in bold and regular message text");

const rentalConversation = fs.readFileSync(path.join(root, "src/components/rentals/RentalConversation.tsx"), "utf8");
assert.match(rentalConversation, /resolveRentalChatLink\(rawUrl, suppliedLabel, \{ allowAdminNavigation \}\)/,
  "rental chat links pass through the role-aware route allowlist");
assert.match(rentalConversation, /return <FormattedChatMessage text=\{displayText\} resolveLink=\{resolveLink\} tone="rental"(?: quoteSummary=\{quoteSummary\})? suppressInternalRouteDiagnostics=\{suppressInternalRouteDiagnostics\} suppressActionUrls=\{suppressActionUrls\} \/>/,
  "Renter, admin-rental and general support chat all render through the shared formatter with scoped diagnostics and duplicate-action filtering");
assert.match(rentalConversation, /suppressInternalRouteDiagnostics=\{!admin && m\.sender !== "renter"\}/,
  "Only an authenticated admin conversation may display Gaffer routing diagnostics; renters never receive them");

const gaffer = fs.readFileSync(path.join(root, "src/lib/gaffer.ts"), "utf8");
assert.match(gaffer, /RESOLVE FIRST:[\s\S]*Do not use a contact link as a substitute for an answer or an available check/);
assert.match(gaffer, /Only if the customer explicitly asks to email us, provide \[Email the team\]\(mailto:\$\{CONTACT_EMAIL\}\)/);
assert.match(gaffer, /latestCustomerMessage:\s*lastUser/);
assert.doesNotMatch(gaffer, /supportRequested/);
assert.match(gaffer, /if \(!process\.env\.OPENROUTER_API_KEY[\s\S]*?The assistant isn't configured yet\.[\s\S]*?\[open the contact form\]\(\/contact\)/,
  "chat clients get an actionable contact form when Gaffer is not configured; email and voice callers retain their existing unavailable sentinel");
const botBubble = fs.readFileSync(path.join(root, "src/components/BotBubble.tsx"), "utf8");
assert.doesNotMatch(botBubble, /Keep chatting with Gaffer/, "the always-visible composer is not repeated as a duplicate button");
assert.doesNotMatch(botBubble, /hasChatContactAction\(m\.content\)/, "contact links do not create a second, unrelated chat action");
console.log("Chat formatting, safe contact actions, and duplicate controls passed.");
