const assert = require('node:assert/strict');
const { load, setMock } = require('./lib/rentalTestHarness.cjs');
for (const [name, file] of Object.entries({ '@/lib/pricing': 'src/lib/pricing.ts', '@/lib/dates': 'src/lib/dates.ts', '@/lib/voiceDates': 'src/lib/voiceDates.ts', '@cvx/lib/gafferDiscount': 'convex/lib/gafferDiscount.ts' })) setMock(name, load(file));
const refs = [];
let cursor = 0, delayed = false, resolveStock, routes = [], emails = [], challenges = [], failNextCartEmailResponse = false;
let catalogMatches = [], categoryRows = [], availabilityResults = { camera: { ok: true } }, addedItems = [];
let cart = { items: [{ key: 'camera', listingId: 'camera', title: 'Camera', start: '2026-11-20', end: '2026-11-21', pickupTime: '10:00', returnTime: '17:00', days: 2, perDay: 30, total: 60, deposit: 50 }], count: 1, subtotal: 60, depositTotal: 50, has: id => cart.items.some(item => item.listingId === id), add: item => addedItems.push(item), close() {}, open() {} };
let lineResults, removedKeys, lastReplacementArgs, lastCandidateArgs;
const convex = {
  query: async (name, args) => {
    if (name === 'availability.forCartLines') {
      const result = lineResults ?? args.items.map(item => availabilityResults[item.listingId]);
      return delayed ? new Promise(resolve => { resolveStock = grouped => resolve({lines: args.items.map(item => grouped[item.listingId])}); }) : {lines: result};
    }
    if (name === 'availability.forCart') {
      lastCandidateArgs = args;
      return delayed ? new Promise(resolve => { resolveStock = resolve; }) : availabilityResults;
    }
    if (name === 'cartReplacements.forCart') {
      lastReplacementArgs = args;
      return {status:'ready',lineStatusByKey:{earlier:'available',later:'unavailable'},results:{later:[{title:'Matching cinema kit',total:125}]}};
    }
    if (name === 'voiceCatalog.search') return { matches: catalogMatches };
    if (name === 'voiceCatalog.byCategory') return categoryRows;
    throw Error(`Unexpected query: ${name}`);
  },
  action: async (name, args) => {
    if (name === 'checkoutCarts.email') {
      emails.push(args);
      if (failNextCartEmailResponse) { failNextCartEmailResponse = false; throw Error('The response was lost after email delivery.'); }
      return { shareKey: args.shareKey };
    }
    if (name === 'accountCodes.request') { challenges.push(args); return { challenge: 'challenge' }; }
    throw Error(`Unexpected action: ${name}`);
  },
};
setMock('react', { useRef: value => refs[cursor++] ?? (refs[cursor - 1] = { current: value }), useState: initial => [initial, () => {}], useCallback: fn => fn, useMemo: fn => fn(), useEffect: () => {} });
setMock('next/navigation', { useRouter: () => ({ push: route => routes.push(route) }) });
setMock('convex/react', {
  useConvex: () => convex,
  useQuery: name => name === 'settings.get' ? { rentalCheckoutEnabled: true } : name === 'catalog.listListings' ? [] : {},
  useMutation: name => async () => { throw Error(`Unexpected mutation: ${name}`); },
});
setMock('@/components/cart/CartProvider', { useCart: () => cart });
setMock('@/components/account/AccountProvider', { useAccount: () => ({}) });
setMock('@/components/account/useCreditBalance', { useCreditBalance: () => undefined });
setMock('@/components/gaffer/GafferFocus', { useGafferFocus: () => ({ focus() {}, suggest: async () => false, suggestedIds: [], focusedId: null }), scrollToId: async () => false });
const { useGafferTools } = load('src/components/gaffer/useGafferTools.ts');
let currentHook;
function render() { cursor = 0; currentHook = useGafferTools(); return currentHook.clientTools; }
(async () => {
  let tools = render();
  delayed = true;
  const pending = tools.go_to_checkout();
  cart = { ...cart, items: [{ ...cart.items[0], pickupTime: '11:00' }] };
  tools = render();
  resolveStock({ camera: { ok: true } });
  assert.match(await pending, /basket changed/i);
  assert(!routes.includes('/checkout'));
  delayed = false;
  assert.match(await tools.go_to_checkout(), /full breakdown/i);
  assert.equal(routes.at(-1), '/cart');
  cart = { ...cart, items: [{ ...cart.items[0], returnTime: '18:00' }] };
  tools = render();
  assert.match(await tools.go_to_checkout(), /full breakdown/i);
  assert.equal(routes.at(-1), '/cart');
  assert.match(await tools.go_to_checkout(), /taking them to checkout/i);
  assert.equal(routes.at(-1), '/checkout');
  const savedCart = cart;
  const earlier = {...cart.items[0], key:'good-camera', start:'2035-11-20', end:'2035-11-21'};
  const later = {...cart.items[0], key:'short-camera', start:'2035-11-27', end:'2035-11-28'};
  cart = {...cart, items:[earlier,later], count:2, removeManyAsync:async keys=>{removedKeys=keys;}};
  availabilityResults = {camera:{ok:false}};
  lineResults = [{ok:true},{ok:false}];
  tools = render();
  await tools.remove_unavailable();
  assert.deepEqual(removedKeys,['short-camera'],'Voice basket removal preserves the same listing rented on an available date');
  cart = savedCart;
  availabilityResults = {camera:{ok:true}};
  lineResults = undefined;
  tools = render();
  const emailArgs = { email: 'renter@example.invalid' };
  const approveEmail = () => {
    currentHook.noteAgentMessage('Shall I email Camera to renter@example.invalid?');
    currentHook.noteCustomerMessage('Yes.');
  };
  assert.match(await tools.email_checkout_cart(emailArgs), /Before emailing/);
  assert.equal(emails.length, 0, 'no email before consent');
  currentHook.noteAgentMessage('Shall I email a different kit to renter@example.invalid?');
  currentHook.noteCustomerMessage('Yes.');
  assert.match(await tools.email_checkout_cart(emailArgs), /Before emailing/, 'unpresented kit cannot be approved');
  approveEmail();
  failNextCartEmailResponse = true;
  assert.match(await tools.email_checkout_cart({ email: 'renter@example.invalid' }), /response was lost/);
  const firstShareKey = emails[0].shareKey;
  assert.match(firstShareKey, /^[A-Za-z0-9_-]{43}$/);
  assert.match(await tools.email_checkout_cart(emailArgs), /Before emailing/);
  approveEmail();
  assert.match(await tools.email_checkout_cart(emailArgs), /was emailed/);
  assert.equal(emails[1].shareKey, firstShareKey, 'uncertain retries reuse the same idempotency key');
  assert.match(await tools.email_checkout_cart(emailArgs), /Before emailing/);
  approveEmail();
  assert.match(await tools.email_checkout_cart(emailArgs), /avoided sending a duplicate/);
  assert.equal(emails.length, 2, 'a completed cart email is not sent again on a duplicate tool call');
  assert.match(await tools.email_checkout_cart(emailArgs), /Before emailing/);
  approveEmail();
  cart = { ...cart, items: [{ ...cart.items[0], pickupTime: '12:00' }] };
  tools = render();
  assert.match(await tools.email_checkout_cart(emailArgs), /Before emailing/, 'changed times invalidate consent');
  currentHook.noteAgentMessage('Shall I email Camera to other@example.invalid?');
  currentHook.noteCustomerMessage('Yes');
  assert.match(await tools.email_checkout_cart({ email: 'other@example.invalid' }), /Before emailing/, 'a different recipient needs its own confirmation');
  assert.equal(emails.length, 2);

  await tools.setup_account({ email: 'renter@example.invalid', name: 'Test Renter', phone: '07123456789' });
  assert.equal(emails.length, 3, 'a changed basket receives a separate email link');
  assert.equal(emails[2].lines[0].pickupTime, '12:00');
  assert.notEqual(emails[2].shareKey, firstShareKey, 'a changed basket cannot reuse the earlier idempotency key');
  assert.equal(challenges[0].cartKey, emails[2].shareKey);
  cart = { ...cart, items: [], count: 0 };
  tools = render();
  await tools.setup_account({ email: 'renter@example.invalid', name: 'Test Renter', phone: '07123456789' });
  assert.equal(challenges[1].cartKey, undefined);

  const requested = { id: 'requested', title: 'Requested camera', slug: 'requested-camera', category: 'Cameras', daily: 40, minDays: 1 };
  const alternative = { id: 'alternative', title: 'Alternative camera', slug: 'alternative-camera', category: 'Cameras', daily: 25, minDays: 1 };
  catalogMatches = [requested];
  categoryRows = [requested, alternative];
  cart = { ...cart, items: [], count: 0, subtotal: 0, depositTotal: 0 };
  availabilityResults = { requested: { ok: false, available: 0 }, alternative: {} };
  tools = render();
  const unconfirmedAdd = await tools.add_to_basket({ item: requested.title, start: '2035-11-20', end: '2035-11-21' });
  assert.match(unconfirmedAdd, /booked out/i);
  assert.match(unconfirmedAdd, /couldn't confirm whether any other items are free/i);
  assert.doesNotMatch(unconfirmedAdd, /nothing else.*free/i, 'an unknown alternative query must not be reported as no free inventory');
  assert.equal(addedItems.length, 0, 'a booked-out item is not added while alternatives are being checked');

  tools = render();
  const unconfirmedSuggestion = await tools.suggest_alternatives({ item: requested.title, start: '2035-11-20', end: '2035-11-21' });
  assert.match(unconfirmedSuggestion, /couldn't confirm whether other Cameras items are free/i);
  assert.doesNotMatch(unconfirmedSuggestion, /nothing else.*free/i, 'unknown inventory must stay distinct from confirmed zero stock');

  availabilityResults = { requested: { ok: false, available: 0 }, alternative: { ok: false, available: 0 } };
  tools = render();
  const confirmedEmpty = await tools.suggest_alternatives({ item: requested.title, start: '2035-11-20', end: '2035-11-21' });
  assert.match(confirmedEmpty, /Nothing else in Cameras is free/i, 'confirmed zero availability can be stated plainly');

  availabilityResults = { requested: { ok: false, available: 0 }, alternative: { ok: true, available: 2 } };
  tools = render();
  const confirmedAlternative = await tools.suggest_alternatives({ item: requested.title, start: '2035-11-20', end: '2035-11-21' });
  assert.match(confirmedAlternative, /Alternative camera at £25 a day/);
  const saved = {...requested, listingId:requested.id, total:40, days:1, start:'2035-11-20', end:'2035-11-20'};
  cart = {...cart, items:[{...saved,key:'earlier'},{...saved,key:'later',start:'2035-11-22',end:'2035-11-22'}],count:2};
  tools = render();
  assert.match(await tools.suggest_alternatives({item:requested.title}),/which.*dates/i,'A repeated title requires the rental window');
  assert.equal(lastReplacementArgs,undefined,'An ambiguous request must not query an arbitrary date');
  const laterSuggestion=await tools.suggest_alternatives({item:requested.title,start:'2035-11-22',end:'2035-11-22'});
  assert.match(laterSuggestion,/Matching cinema kit/,'An exact rental window chooses its own stock result');
  const otherSuggestion=await tools.suggest_alternatives({item:requested.title,start:'2035-11-24',end:'2035-11-24'});
  assert.match(otherSuggestion,/Alternative camera/,'A new rental period uses a separate stock check');
  assert.equal(lastCandidateArgs.items.at(-1).start,Date.UTC(2035,10,24),'Gaffer checks the new date rather than reusing a saved date');
  cart = {...cart, items:[cart.items[1],{...cart.items[1],key:'later-copy'}],count:2};
  tools = render();
  const groupedSuggestion=await tools.suggest_alternatives({item:requested.title,start:'2035-11-22',end:'2035-11-22'});
  assert.match(groupedSuggestion,/2 copies.*replacement set/i,'A single substitute is not advertised as covering a two-copy rental');
  console.log('PASS Gaffer preserves unknown availability, distinguishes confirmed empty alternatives, rejects stale checkout checks and keeps account links current.');
})().catch(error => { console.error(error); process.exitCode = 1; });
