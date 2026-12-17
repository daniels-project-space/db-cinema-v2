const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const esbuild = require('esbuild');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

(async () => {
  const root = path.resolve(__dirname, '..');
  const fixtures = {
    'convex/react': 'export const useMutation=()=>()=>Promise.resolve();',
    '@cvx/_generated/api': 'export const api={manualBookingVerification:{decide:"decide"}};',
  };
  const result = await esbuild.build({ entryPoints: [path.join(root, 'src/components/admin/ManualBookingVerification.tsx')], bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', external: ['react', 'react/jsx-runtime'], plugins: [{ name: 'fixtures', setup(build) { build.onResolve({ filter: /.*/ }, args => fixtures[args.path] ? { path: args.path, namespace: 'fixture' } : undefined); build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'js', contents: fixtures[args.path] })); } }] });
  const loaded = new Module(path.join(root, 'manual-verification-ui-test.cjs'), module);
  loaded.filename = path.join(root, 'manual-verification-ui-test.cjs'); loaded.paths = module.paths;
  loaded._compile(result.outputFiles[0].text, loaded.filename);
  const booking = { _id: 'test', diditSessionId: 'session', idVerifyStatus: 'manual_review', verificationEvidenceRevision: 2 };
  const render = value => renderToStaticMarkup(React.createElement(loaded.exports.ManualBookingVerification, { token: 'fixture', booking: value }));
  const markup = render(booking);
  assert.match(markup, /this rental only/i);
  assert.match(markup, /Does not change Didit/);
  assert.match(markup, /disabled=""[^>]*>Approve this rental manually/);
  const decided = render({ ...booking, manualVerificationDecision: { reason: 'Reviewed evidence', decidedAt: 1700000000000, sessionId: 'session', evidenceRevision: 2 } });
  assert.match(decided, /Manually verified for this rental/);
  assert.match(decided, /Revoke manual decision/);
  assert.doesNotMatch(render({ ...booking, manualVerificationDecision: { reason: 'stale', decidedAt: 1700000000000, sessionId: 'session', evidenceRevision: 1 } }), /Manually verified for this rental/);
  const gate = await esbuild.build({ entryPoints: [path.join(root, 'shared/renterRentalActionGate.ts')], bundle: true, write: false, platform: 'node', format: 'cjs' });
  const gateModule = new Module(path.join(root, 'manual-verification-gate-test.cjs'), module); gateModule.filename = path.join(root, 'manual-verification-gate-test.cjs'); gateModule._compile(gate.outputFiles[0].text, gateModule.filename);
  assert.equal(gateModule.exports.MANUAL_BOOKING_VERIFICATION_READY, false);
  const workspace = require('node:fs').readFileSync(path.join(root, 'src/components/admin/RentalWorkspace.tsx'), 'utf8');
  assert.match(workspace, /MANUAL_BOOKING_VERIFICATION_READY && showDiditReviewTab && b\.verificationProvider === "didit" && <ManualBookingVerification/);
  console.log('Manual verification admin UI and disabled gate passed.');
})().catch(error => { console.error(error); process.exitCode = 1; });
