"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { groupCallSummaryPoints, preferredCallSummaryPoints } from "@/lib/gafferCallSummary";
import { withActionDeadline } from "@/lib/withActionDeadline";

/**
 * INTERNAL ONLY — Gaffer voice-call log for the admin panel.
 *
 * Nothing here is ever rendered on a public route: it lives behind the admin
 * passcode gate, and the data is fetched through /api/admin/gaffer-calls, which
 * re-checks the token server-side (a stolen bundle gets you nothing).
 *
 * Transcripts are pulled on demand, one call at a time, so opening this tab
 * doesn't drag hundreds of full conversations over the wire.
 */

type Call = {
  id: string;
  startedAt: number;
  durationSecs: number;
  messageCount: number;
  status: string;
  callSuccessful: "success" | "failure" | "unknown";
  title: string | null;
  summary: string | null;
  channel: "web" | "phone" | "unknown";
  source: string;
  terminationReason: string | null;
};

type Metrics = {
  total: number;
  connected: number;
  last24h: number;
  last7d: number;
  last30d: number;
  web: number;
  phone: number;
  totalSecs: number;
  avgSecs: number;
  successful: number;
  failed: number;
  truncated: boolean;
};

type Turn = { role: "gaffer" | "caller"; at: number; message: string };
type GafferTelemetry = {
  counts: {
    connected: number;
    conversationMetadata: number;
    interruption: number;
    agentCorrection: number;
    agentResponseStart: number;
    agentResponseStop: number;
    agentSpeakingStart: number;
    agentSpeakingStop: number;
    disconnected: number;
  };
  events: { sequence: number; kind: string; at: number; providerEventId?: number; agentWasSpeaking?: boolean; originalResponseChars?: number; correctedResponseChars?: number }[];
  eventCount: number;
  timelineTruncated: boolean;
  expiresAt: number;
};
type Detail = { id: string; summary: string | null; durationSecs: number; turns: Turn[]; telemetry: GafferTelemetry | null };
type ProviderAgentSettings = {
  role: string;
  agentId: string;
  name: string | null;
  available: boolean;
  providerStatus: number | null;
  turnEagerness?: string | null;
  turnTimeoutSeconds?: number | null;
  turnModel?: string | null;
  speculativeTurn?: boolean | null;
  interruptionsEnabled?: boolean | null;
  noisyEnvironmentDetection?: boolean | null;
  noisyEnvironmentMessageConfigured?: boolean | null;
  backgroundVoiceDetection?: boolean | null;
  firstMessageInterruptionsDisabled?: boolean | null;
  updatedAt?: number | null;
};

const dur = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const when = (ms: number) => {
  const date = new Date(ms);
  return Number.isFinite(date.getTime()) ? date.toLocaleString("en-GB", {
    timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  }) : "Time unavailable";
};

function Tile({ label, value, accent }: { label: string; value: number | string; accent?: boolean }) {
  return (
    <div className="rounded-2xl glass p-4">
      <div className={`font-display text-2xl font-bold ${accent ? "gradient-text" : "text-white/90"}`}>{value}</div>
      <div className="mt-1 text-[11px] uppercase tracking-wide text-white/40">{label}</div>
    </div>
  );
}

export function AdminGafferCalls({ token }: { token: string }) {
  const [data, setData] = useState<{ calls: Call[]; metrics: Metrics } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [listToken, setListToken] = useState(token);
  const listGeneration = useRef(0);
  const [callSearch, setCallSearch] = useState("");
  const [callChannel, setCallChannel] = useState<"all" | Call["channel"]>("all");
  const [callOutcome, setCallOutcome] = useState<"all" | Call["callSuccessful"]>("all");

  const [openId, setOpenId] = useState<string | null>(null);
  const openCallId = useRef<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [detailToken, setDetailToken] = useState<string | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const detailGeneration = useRef(0);
  const currentToken = useRef(token);
  currentToken.current = token;
  const [voiceSettings, setVoiceSettings] = useState<ProviderAgentSettings[] | null>(null);
  const [voiceSettingsOpen, setVoiceSettingsOpen] = useState(false);
  const [voiceSettingsBusy, setVoiceSettingsBusy] = useState(false);
  const [voiceSettingsError, setVoiceSettingsError] = useState<string | null>(null);
  const [settingsToken, setSettingsToken] = useState(token);
  const settingsGeneration = useRef(0);

  const loadCallDetail = useCallback(async (id: string) => {
    const generation = ++detailGeneration.current;
    const isCurrent = () => detailGeneration.current === generation && currentToken.current === token;
    setDetailError(null);
    setDetail(null);
    setDetailBusy(true);
    try {
      const { response, data: j } = await withActionDeadline(
        fetch("/api/admin/gaffer-calls", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token, conversationId: id }),
        }).then(async response => ({ response, data: await response.json() })),
        "The transcript is taking too long. Try loading it again.",
      );
      if (!response.ok) throw new Error("Transcript unavailable. Try loading it again.");
      if (j?.id !== id) throw new Error("Transcript does not match the selected call.");
      if (!Array.isArray(j.turns)) throw new Error("Couldn’t read this transcript. Try loading it again.");
      if (!isCurrent()) return;
      setDetailToken(token);
      setDetail(j);
    } catch (e: any) {
      if (isCurrent()) setDetailError(e?.message ?? "Transcript unavailable.");
    } finally {
      if (isCurrent()) setDetailBusy(false);
    }
  }, [token]);

  const load = useCallback(async (refresh = false) => {
    const generation = ++listGeneration.current;
    const isCurrent = () => listGeneration.current === generation && currentToken.current === token;
    if (!refresh) {
      setListToken(token);
      setData(null);
    }
    setLoading(true);
    setError(null);
    try {
      const { response, data: j } = await withActionDeadline(
        fetch("/api/admin/gaffer-calls", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token }),
        }).then(async response => ({ response, data: response.ok ? await response.json() : null })),
        "Gaffer calls are taking too long to load.",
      );
      if (!isCurrent()) return;
      if (response.status === 401 || response.status === 403) {
        detailGeneration.current += 1;
        settingsGeneration.current += 1;
        openCallId.current = null;
        setOpenId(null);
        setDetail(null);
        setDetailError(null);
        setDetailBusy(false);
        setVoiceSettings(null);
        setVoiceSettingsOpen(false);
        setVoiceSettingsError(null);
        setVoiceSettingsBusy(false);
        setData(null);
        throw new Error("Couldn’t confirm access to Gaffer calls. Retry or sign in again.");
      }
      if (!response.ok) throw new Error("Could not load Gaffer calls.");
      if (!Array.isArray(j?.calls) || !j?.metrics) throw new Error("Could not read the call list.");
      setData(j);
      const refreshId = openCallId.current;
      if (refresh && refreshId) {
        if (j.calls.some((call: Call) => call.id === refreshId)) void loadCallDetail(refreshId);
        else {
          detailGeneration.current += 1;
          openCallId.current = null;
          setOpenId(null);
          setDetail(null);
          setDetailError(null);
          setDetailBusy(false);
        }
      }
    } catch (e: any) {
      if (isCurrent()) setError(e?.message ?? "Could not load calls.");
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [token, loadCallDetail]);

  useEffect(() => { void load(); return () => { listGeneration.current += 1; }; }, [load]);

  useEffect(() => {
    openCallId.current = null;
    setCallSearch("");
    setCallChannel("all");
    setCallOutcome("all");
    setOpenId(null);
    setDetail(null);
    setDetailBusy(false);
    setDetailError(null);
    setVoiceSettings(null);
    setVoiceSettingsOpen(false);
    setVoiceSettingsError(null);
    setVoiceSettingsBusy(false);
    return () => { detailGeneration.current += 1; settingsGeneration.current += 1; };
  }, [token]);

  async function loadVoiceSettings() {
    const generation = ++settingsGeneration.current;
    const isCurrent = () => settingsGeneration.current === generation && currentToken.current === token;
    setSettingsToken(token);
    setVoiceSettingsBusy(true);
    setVoiceSettingsError(null);
    try {
      const { response, data: j } = await withActionDeadline(
        fetch("/api/admin/gaffer-calls", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ token, action: "settings" }),
        }).then(async response => ({ response, data: await response.json() })),
        "Voice settings are taking too long to load.",
      );
      if (!response.ok || !Array.isArray(j?.agents)) throw new Error("Could not read voice settings.");
      if (isCurrent()) setVoiceSettings(j.agents);
    } catch (e: any) {
      if (isCurrent()) setVoiceSettingsError(e?.message ?? "Could not read provider settings.");
    } finally {
      if (isCurrent()) setVoiceSettingsBusy(false);
    }
  }

  function toggleVoiceSettings() {
    if (voiceSettingsOpen) {
      setVoiceSettingsOpen(false);
      return;
    }
    setVoiceSettingsOpen(true);
    if (settingsToken !== token || (!voiceSettings && !voiceSettingsBusy && !voiceSettingsError)) {
      void loadVoiceSettings();
    }
  }

  function openCall(id: string) {
    if (openCallId.current === id) {
      detailGeneration.current += 1;
      openCallId.current = null;
      setOpenId(null);
      setDetail(null);
      setDetailError(null);
      setDetailBusy(false);
      return;
    }
    openCallId.current = id;
    setOpenId(id);
    void loadCallDetail(id);
  }

  if (listToken !== token || (loading && !data)) return <div role="status" className="mt-6 text-sm text-white/55">Loading Gaffer calls…</div>;

  if (error && !data) {
    return (
      <div className="mt-6 rounded-xl border border-rose-400/25 bg-rose-500/[0.06] px-4 py-3 text-sm text-rose-200/90">
        <p role="alert">{error}</p>
        <button type="button" onClick={() => void load(true)} className="mt-2 min-h-11 rounded-md border border-white/15 px-3 text-white/85 focus-visible:outline focus-visible:outline-accent-300">
          Retry call list
        </button>
      </div>
    );
  }

  const m = data!.metrics;
  const calls = data!.calls;
  const searchWords = callSearch.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const visibleCalls = calls.filter(call => {
    const text = [call.title, call.summary, call.channel, call.source, call.id].filter(Boolean).join(" ").toLocaleLowerCase();
    return (callChannel === "all" || call.channel === callChannel) &&
      (callOutcome === "all" || call.callSuccessful === callOutcome) &&
      searchWords.every(word => text.includes(word));
  });
  const filtersActive = !!searchWords.length || callChannel !== "all" || callOutcome !== "all";

  return (
    <section className="mt-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label="Gaffer calls · total" value={m.total} accent />
        <Tile label="Calls · 7 days" value={m.last7d} />
        <Tile label="Calls · 24h" value={m.last24h} />
        <Tile label="Avg call length" value={dur(m.avgSecs)} />
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl glass px-4 py-2 text-xs text-white/50">
        <span><b className="text-white/80">{m.web}</b> from the website</span>
        <span className="text-white/20">·</span>
        <span><b className="text-white/80">{m.phone}</b> by phone</span>
        <span className="text-white/20">·</span>
        <span><b className="text-white/80">{m.last30d}</b> in 30 days</span>
        <span className="text-white/20">·</span>
        <span><b className="text-white/80">{dur(m.totalSecs)}</b> total talk time</span>
        <span className="text-white/20">·</span>
        <span><b className="text-emerald-300">{m.successful}</b> rated successful</span>
        {m.failed > 0 && (
          <>
            <span className="text-white/20">·</span>
            <span><b className="text-rose-300">{m.failed}</b> failed</span>
          </>
        )}
        <button type="button" onClick={() => void load(true)} disabled={loading} className="ml-auto min-h-11 px-2 text-white/65 underline underline-offset-2 hover:text-white disabled:opacity-60">
          {loading ? "Refreshing…" : "Refresh"}
        </button>
        <button type="button" onClick={toggleVoiceSettings} aria-expanded={settingsToken === token && voiceSettingsOpen} aria-controls="gaffer-voice-settings" className="min-h-11 rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] text-white/65 transition hover:border-accent-300/30 hover:text-white">
          Voice settings
        </button>
      </div>
      {error && <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 rounded-xl border border-amber-300/20 bg-amber-500/[0.06] px-3 py-1 text-xs text-amber-100/85">
        <p role="status">{error} Showing the previous results.</p>
        <button type="button" onClick={() => void load(true)} className="min-h-11 rounded-lg px-2 underline underline-offset-2">Retry call list</button>
      </div>}

      <section id="gaffer-voice-settings" hidden={settingsToken !== token || !voiceSettingsOpen} className="mt-3 rounded-xl border border-white/[0.08] bg-white/[0.025] p-3" aria-label="Voice provider settings">
        {settingsToken === token && voiceSettingsOpen && <>
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <strong className="text-xs text-white/80">Voice provider settings</strong>
          {(voiceSettings || voiceSettingsError) && <button type="button" disabled={voiceSettingsBusy} onClick={() => void loadVoiceSettings()} className="min-h-11 rounded-lg px-2 text-xs text-white/65 hover:text-white disabled:opacity-60">
            {voiceSettingsError ? "Retry settings" : "Refresh settings"}
          </button>}
        </div>
        {voiceSettingsBusy && <p role="status" className="mt-2 text-xs text-white/65">Loading voice settings…</p>}
        {voiceSettingsError && <p role="alert" className="mt-2 text-xs text-rose-300/80">{voiceSettingsError}</p>}
        {voiceSettings?.length === 0 && !voiceSettingsBusy && !voiceSettingsError && <p className="mt-2 text-xs text-white/65">No voice agents configured.</p>}
        {voiceSettings && <div className="mt-2 grid gap-2 md:grid-cols-2">{voiceSettings.map(agent => {
          const settings = [
            {label: "Turn timing", value: agent.turnEagerness},
            {label: "Interruptions", value: agent.interruptionsEnabled},
            {label: "Silence timeout", value: agent.turnTimeoutSeconds == null ? null : `${agent.turnTimeoutSeconds}s`},
            {label: "Background voice filter", value: agent.backgroundVoiceDetection},
            {label: "Other-voice detection", value: agent.noisyEnvironmentDetection},
            {label: "Other-voice prompt", value: agent.noisyEnvironmentMessageConfigured == null ? null : agent.noisyEnvironmentMessageConfigured ? "set" : "missing"},
            {label: "Speculative turn", value: agent.speculativeTurn},
          ].filter(setting => setting.value != null);
          return <article key={agent.agentId} className="min-w-0 rounded-lg border border-white/[0.08] bg-black/20 px-3 py-2.5">
            <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs [overflow-wrap:anywhere]">
              <strong className="text-white/85">{agent.role}</strong>
              {agent.name && <span className="text-white/55">{agent.name}</span>}
            </div>
            {!agent.available ? <p className="mt-2 text-xs text-amber-200/80">Provider settings unavailable{agent.providerStatus ? ` · ${agent.providerStatus}` : ""}</p>
              : settings.length === 0 ? <p className="mt-2 text-xs text-white/60">No settings reported.</p>
              : <dl className="mt-2 divide-y divide-white/[0.06] border-t border-white/[0.06] text-xs">{settings.map(({label, value}) =>
                <div key={label} className="flex flex-wrap justify-between gap-x-3 gap-y-1 py-1.5">
                  <dt className="text-white/60">{label}</dt>{" "}
                  <dd className="font-medium text-white/85">{typeof value === "boolean" ? value ? "on" : "off" : value}</dd>
                </div>
              )}</dl>}
          </article>;
        })}</div>}
        </>}
      </section>

      {m.truncated && (
        <p className="mt-2 text-[11px] text-amber-200/70">
          Some conversations could not be loaded. Check ElevenLabs for the complete call history.
        </p>
      )}


      <h2 className="mt-8 font-display text-lg font-semibold text-white/80">
        Conversations ({visibleCalls.length})
      </h2>

      <div className="mt-3 grid min-w-0 gap-2 rounded-xl border border-white/10 bg-white/[0.025] p-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <label className="grid min-w-0 gap-1 text-xs text-white/65">
          Search loaded calls
          <input type="search" value={callSearch} onChange={event => setCallSearch(event.target.value)} placeholder="Title, summary or call ID"
            className="min-h-11 min-w-0 rounded-lg border border-white/15 bg-black/20 px-3 text-sm text-white/90 focus-visible:outline focus-visible:outline-accent-300" />
        </label>
        <label className="grid min-w-0 gap-1 text-xs text-white/65">
          Channel
          <select value={callChannel} onChange={event => setCallChannel(event.target.value as typeof callChannel)}
            className="min-h-11 min-w-0 rounded-lg border border-white/15 bg-[#20211f] px-3 text-sm text-white/90">
            <option value="all">All channels</option><option value="phone">Phone</option><option value="web">Web</option><option value="unknown">Unknown</option>
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-xs text-white/65">
          Provider outcome
          <select value={callOutcome} onChange={event => setCallOutcome(event.target.value as typeof callOutcome)}
            className="min-h-11 min-w-0 rounded-lg border border-white/15 bg-[#20211f] px-3 text-sm text-white/90">
            <option value="all">All outcomes</option><option value="success">Completed</option><option value="failure">Unsuccessful</option><option value="unknown">Not reported</option>
          </select>
        </label>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-white/55 sm:col-span-3">
          <p role="status">Showing {visibleCalls.length} of {calls.length} loaded calls. Search covers titles and summaries.</p>
          {filtersActive && <button type="button" onClick={() => { setCallSearch(""); setCallChannel("all"); setCallOutcome("all"); }} className="min-h-11 rounded-lg px-3 text-white/80 underline underline-offset-2">Clear filters</button>}
        </div>
      </div>
      <div className="mt-3 flex flex-col gap-2">
        {calls.length === 0 && <div className="text-sm text-white/30">No calls yet.</div>}
        {calls.length > 0 && visibleCalls.length === 0 && <p className="text-sm text-white/65">No loaded calls match these filters.</p>}
        {visibleCalls.map((c) => {
          const open = openId === c.id;
          const hasCurrentDetail = open && detail?.id === c.id && detailToken === token;
          const summaryPoints = preferredCallSummaryPoints(c.summary, hasCurrentDetail ? detail.summary : undefined);
          const summarySections = groupCallSummaryPoints(summaryPoints);
          const callLabel = c.title?.trim() || `${c.channel === "phone" ? "Phone call" : c.channel === "web" ? "Web call" : "Call"} · ${when(c.startedAt)}`;
          const transcriptId = `gaffer-transcript-${c.id}`;
          return (
            <div key={c.id} className="rounded-2xl border border-white/[0.06] bg-[#141414]">
              <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-5">
                <span
                  className={`rounded px-2 py-0.5 text-[10px] uppercase tracking-wide ${
                    c.channel === "phone"
                      ? "bg-sky-500/15 text-sky-300"
                      : "bg-accent-500/15 text-accent-300"
                  }`}
                >
                  {c.channel === "phone" ? "Phone" : c.channel === "web" ? "Web" : c.source}
                </span>
                <span className="font-mono text-xs text-white/45">{when(c.startedAt)}</span>
                <span className="font-mono text-xs text-white/45">{dur(c.durationSecs)}</span>
                <span className="text-xs text-white/30">{c.messageCount} turns</span>
                {c.callSuccessful !== "unknown" && (
                  <span
                    className={`text-[10px] uppercase tracking-wide ${
                      c.callSuccessful === "success" ? "text-emerald-400/80" : "text-rose-400/80"
                    }`}
                  >
                    {c.callSuccessful === "success" ? "Provider: completed" : "Provider: unsuccessful"}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => void openCall(c.id)}
                  aria-label={`${open ? "Hide transcript" : "Show transcript"} for ${callLabel}`}
                  aria-expanded={open}
                  aria-controls={transcriptId}
                  data-testid={`gaffer-call-transcript-${c.id}`}
                  className="ml-auto min-h-11 rounded-lg border border-white/10 bg-white/[0.035] px-3 text-xs font-medium text-white/70 hover:bg-white/[0.08] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-300"
                >{open ? "Hide transcript" : "Transcript"}</button>
              </div>
              <section aria-label={`Call summary for ${callLabel}`} data-testid={`gaffer-call-summary-${c.id}`} className="@container mx-4 mb-4 min-w-0 rounded-xl border border-white/[0.07] bg-white/[0.025] px-4 py-3 sm:mx-5">
                <h3 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-accent-300/75">Call summary</h3>
                {c.title && <p className="mt-1 text-sm font-semibold text-white/90 [overflow-wrap:anywhere]">{c.title}</p>}
                {summarySections.length ? <div className={`mt-2 grid gap-2 ${summarySections.length > 1 ? "@[32rem]:grid-cols-2" : ""}`}>
                  {summarySections.map(section => <div key={section.id} className="min-w-0 rounded-lg border border-white/[0.05] bg-black/10 px-2.5 py-2">
                    <h4 className="text-[10px] font-semibold uppercase tracking-[0.12em] text-white/55">{section.label}</h4>
                    <ul className="mt-1 list-disc space-y-1 pl-4 text-xs leading-relaxed text-white/70 marker:text-accent-300">
                      {section.points.map(point => <li key={point} className="[overflow-wrap:anywhere]">{point}</li>)}
                    </ul>
                  </div>)}
                </div> : <p className="mt-1 text-xs text-white/55">No substantive summary available. Open the transcript for details.</p>}
              </section>

              <section id={transcriptId} aria-label={`Transcript for ${callLabel}`} hidden={!open} className="border-t border-white/[0.06] px-4 py-3 sm:px-5">
                {open && <>
                  {detailBusy && <div role="status" className="text-xs text-white/55">Fetching transcript…</div>}
                  {detailError && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-rose-200/90">
                    <p role="alert">{detailError}</p>
                    <button type="button" className="min-h-11 rounded-md border border-white/15 px-3 text-white/85 focus-visible:outline focus-visible:outline-accent-300" onClick={() => void loadCallDetail(c.id)}>Retry transcript</button>
                  </div>}
                  {hasCurrentDetail && <>
                    <h3 className="mb-3 text-sm font-semibold text-white/90">Call transcript</h3>
                    {detail.turns.length === 0 ? <p className="text-sm text-white/65">No spoken turns recorded on this call.</p> : (
                      <ol role="list" aria-label="Spoken turns in order" className="space-y-2">
                        {detail.turns.map((t, i) => (
                          <li key={i} className="grid min-w-0 items-start gap-x-4 gap-y-1 rounded-xl border border-white/[0.08] bg-white/[0.025] px-3 py-2.5 sm:grid-cols-[7rem_minmax(0,1fr)]">
                            <div className="flex items-center justify-between gap-2 sm:flex-wrap sm:justify-start">
                              <span className={`text-xs font-semibold ${t.role === "gaffer" ? "text-accent-300" : "text-white/85"}`}>{t.role === "gaffer" ? "Gaffer" : "Caller"}</span>
                              <span className="font-mono text-xs tabular-nums text-white/65"><span className="sr-only">Elapsed time </span>{dur(t.at)}</span>
                            </div>
                            <p data-testid="gaffer-transcript-utterance" className="min-w-0 whitespace-pre-wrap text-[13px] leading-relaxed text-white/85 [overflow-wrap:anywhere] sm:text-sm">{t.message}</p>
                          </li>
                        ))}
                      </ol>
                    )}
                    <details className="mt-4 rounded-xl border border-white/[0.08] bg-white/[0.025] px-3">
                      <summary className="min-h-11 cursor-pointer content-center rounded-md text-xs font-medium text-white/75 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-300">Voice timing diagnostics</summary>
                      <div className="pb-3">
                        {detail.telemetry ? (
                          <>
                            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-white/70">
                              <span>{detail.telemetry.counts.interruption} interruptions</span>
                              <span>{detail.telemetry.counts.agentCorrection} corrections</span>
                              <span>{detail.telemetry.counts.agentResponseStart}/{detail.telemetry.counts.agentResponseStop} response starts/stops</span>
                              <span>{detail.telemetry.counts.agentSpeakingStart}/{detail.telemetry.counts.agentSpeakingStop} speech starts/stops</span>
                            </div>
                            <div className="mt-2 flex flex-col gap-1">
                              {detail.telemetry.events.slice(-24).map((event) => (
                                <div key={event.sequence} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-white/65 [overflow-wrap:anywhere]">
                                  <span>{new Date(event.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
                                  <span>{event.kind.replaceAll("_", " ")}</span>
                                  {event.agentWasSpeaking !== undefined && <span>{event.agentWasSpeaking ? "Gaffer speaking" : "Gaffer quiet"}</span>}
                                  {event.originalResponseChars !== undefined && event.correctedResponseChars !== undefined && <span>{event.originalResponseChars} → {event.correctedResponseChars} chars</span>}
                                  {event.providerEventId !== undefined && <span>provider event {event.providerEventId}</span>}
                                </div>
                              ))}
                            </div>
                            {(detail.telemetry.timelineTruncated || detail.telemetry.events.length > 24) && (
                              <div className="mt-2 text-[10px] text-white/35">Showing the latest {Math.min(24, detail.telemetry.eventCount)} of {detail.telemetry.eventCount} metadata events.</div>
                            )}
                            <div className="mt-2 text-[10px] text-white/30">No audio or transcript content is stored in this diagnostic trace.</div>
                          </>
                        ) : (
                          <div className="mt-2 text-xs text-white/40">No client event trace was recorded for this call.</div>
                        )}
                      </div>
                    </details>
                  </>}
                </>}
              </section>
            </div>
          );
        })}
      </div>
    </section>
  );
}
