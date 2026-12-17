const assert = require("node:assert/strict");
const { load, setMock } = require("./lib/rentalTestHarness.cjs");

process.env.NEXT_PUBLIC_CONVEX_URL = "https://synthetic.invalid";
process.env.ELEVENLABS_API_KEY = "fixture";
process.env.NEXT_PUBLIC_GAFFER_AGENT_ID = "sales";
process.env.NEXT_PUBLIC_GAFFER_SUPPORT_AGENT_ID = "support";
setMock("next/server", { NextResponse: { json: (body, options = {}) => ({ body, status: options.status ?? 200, headers: options.headers }) } });
setMock("convex/browser", { ConvexHttpClient: class { async query(_ref, args) { return { ok: args.token === "admin" }; } } });
setMock("@cvx/_generated/api", { api: { adminAuth: { verify: "adminAuth.verify" }, analytics: { gafferCallTelemetryForAdmin: "analytics.gafferCallTelemetryForAdmin" } } });
const route = load("src/app/api/admin/gaffer-calls/route.ts");
const request = token => ({ json: async () => ({ token }) });
const requests = [];
let missingCursor = false;
let malformedSummary = false;
let detailIdentity = { agent_id: "sales", conversation_id: "sales-call" };
let foreignList = false;
let malformedList = false;
let missingHasMore = false;
let duplicateRows = null;
global.fetch = async input => {
  const url = new URL(String(input));
  requests.push(url);
  if (url.pathname.endsWith("/conversations/sales-call")) {
    return { ok: true, status: 200, json: async () => ({ ...detailIdentity, analysis: { transcript_summary: malformedSummary ? { unexpected: true } : "Detailed summary" }, transcript: [{role:"user",message:"Private transcript"},{role:"agent",message:"Gaffer reply"},{role:"system",message:"Internal provider event"},{role:"tool",message:"Tool result"},{message:"Unknown speaker"},{role:"user",message:"  "}] }) };
  }
  const agent = url.searchParams.get("agent_id");
  const cursor = url.searchParams.get("cursor");
  if (malformedList) return {ok:true,status:200,json:async()=>({has_more:false})};
  if (missingHasMore) return {ok:true,status:200,json:async()=>({conversations:[]})};
  const conversation = (id, started) => ({ agent_id: foreignList && id === "sales-call" ? "unrelated" : agent, conversation_id: id, start_time_unix_secs: started, call_duration_secs: 10, message_count: 1, status: "done", call_successful: "success", transcript_summary: malformedSummary ? { unexpected: true } : `${id} summary`, call_summary_title: malformedSummary ? ["unexpected"] : "Call title" });
  if (duplicateRows) return { ok: true, status: 200, json: async () => ({
    conversations: duplicateRows[agent].map(row => ({ ...conversation("shared-call", 20), ...row })), has_more: false,
  }) };
  const data = agent === "sales" && !cursor
    ? { conversations: foreignList ? [null, conversation("sales-call", 10)] : [conversation("sales-call", 10)], has_more: true, next_cursor: missingCursor ? null : "next" }
    : agent === "sales"
      ? { conversations: [conversation("shared-call", 20)], has_more: false }
      : { conversations: [conversation("support-call", 30), conversation("shared-call", 20)], has_more: false };
  return { ok: true, status: 200, json: async () => data };
};

(async () => {
  assert.equal((await route.POST(request("renter"))).status, 401);
  assert.equal(requests.length, 0);
  const result = await route.POST(request("admin"));
  assert.equal(result.status, 200);
  assert.equal(result.headers["Cache-Control"], "private, no-store", "call summaries must not be cached");
  assert.deepEqual(result.body.calls.map(call => call.id), ["support-call", "shared-call", "sales-call"]);
  assert.equal(result.body.calls[0].summary, "support-call summary");
  assert.equal(result.body.metrics.total, 3);
  assert.equal(result.body.metrics.truncated, false);
  assert.equal(requests.length, 3);
  assert(requests.every(url => url.searchParams.get("summary_mode") === "include"));
  const completed = { status: "done", message_count: 8, transcript_summary: "The renter asked for an FX3. Gaffer checked Friday availability." };
  const stale = { status: "in-progress", message_count: 2, transcript_summary: "The caller said hello." };
  for (const [sales, support] of [[completed, stale], [stale, completed], [completed, { ...completed, transcript_summary: null }]]) {
    duplicateRows = { sales: [sales], support: [support] };
    const calls = (await route.POST(request("admin"))).body.calls;
    assert.equal(calls.length, 1);
    assert.equal(calls[0].status, "done");
    assert.equal(calls[0].summary, completed.transcript_summary, "the current summary survives duplicate ordering or a sparse record");
  }
  duplicateRows = { sales: [completed], support: [{ ...completed, message_count: 10, transcript_summary: null }] };
  const newer = (await route.POST(request("admin"))).body.calls[0];
  assert.equal(newer.messageCount, 10);
  assert.equal(newer.summary, null, "an older summary is not attached to a genuinely newer transcript");
  duplicateRows = null;
  malformedSummary = true;
  const malformed = await route.POST(request("admin"));
  assert.equal(malformed.body.calls[0].summary, null, "invalid provider summary is not sent to React");
  assert.equal(malformed.body.calls[0].title, null, "invalid provider title is not sent to React");
  const detail = await route.POST({ json: async () => ({ token: "admin", conversationId: "sales-call" }) });
  assert.equal(detail.body.summary, null, "invalid detail summary is not sent to React");
  assert.equal(detail.headers["Cache-Control"], "private, no-store", "private transcripts must not be cached");
  assert.equal(detail.body.turns[0].message, "Private transcript");
  assert.deepEqual(detail.body.turns.map(turn=>[turn.role,turn.message]),[["caller","Private transcript"],["gaffer","Gaffer reply"]],"provider system, tool, unknown and empty turns must not be attributed to the caller");
  const beforeTraversal=requests.length;
  assert.equal((await route.POST({json:async()=>({token:"admin",conversationId:".."})})).status,404);
  assert.equal(requests.length,beforeTraversal,"invalid identifiers never reach the provider");
  for (const identity of [{agent_id:"unrelated",conversation_id:"sales-call"},{agent_id:"sales",conversation_id:"other"},{conversation_id:"sales-call"}]) {
    detailIdentity=identity;
    const denied=await route.POST({json:async()=>({token:"admin",conversationId:"sales-call"})});
    assert.equal(denied.status,404,"a foreign, mismatched or unidentifiable provider conversation is not exposed");
    assert.equal(JSON.stringify(denied.body).includes("Private transcript"),false);
  }
  foreignList=true;
  const filtered=await route.POST(request("admin"));
  assert(!filtered.body.calls.some(call=>call.id==="sales-call"),"foreign list entries are omitted");
  assert.equal(filtered.body.metrics.truncated,true,"omitted entries are not represented as a complete list");
  foreignList=false;
  malformedList=true;
  assert.equal((await route.POST(request("admin"))).status,502,"an invalid provider response cannot be presented as zero calls");
  malformedList=false;
  missingHasMore=true;
  assert.equal((await route.POST(request("admin"))).status,502,"missing pagination state cannot be represented as complete history");
  missingHasMore=false;
  missingCursor = true;
  const partial = await route.POST(request("admin"));
  assert.equal(partial.body.metrics.truncated, true, "Missing continuation must not masquerade as a complete history");
  console.log("PASS Gaffer call list: both agents, pagination, deduplication, incomplete history and admin gate.");
})().catch(error => { console.error(error); process.exitCode = 1; });
