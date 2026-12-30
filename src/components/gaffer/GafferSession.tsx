"use client";

import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type ReactNode,
} from "react";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { trackFirstPartyEvent } from "@/lib/firstPartyAnalytics";
import { usePathname } from "next/navigation";
import { useGafferTools } from "@/components/gaffer/useGafferTools";
import { createCallMemory } from "./callMemory";
import { voicePublicContext } from "./voiceDisclosure";
import { gafferPickupDisclosureInstruction, TRAFALGAR_PICKUP_AREA } from "../../../shared/pickupLocation";
import { isSignOff, pageBrief } from "@/components/gaffer/callContext";
import { createHintController } from "@/components/gaffer/hintTiming";
import { createResponseTurnGate } from "@/components/gaffer/responseTurnGate";
import { createAudioFrameOrder } from "./audioFrameOrder";
import { micState, requestMic } from "@/components/gaffer/micPermission";
import { isVoiceProviderSetupFailure, voiceDisconnectEnding, VOICE_PROVIDER_SETUP_MESSAGE } from "@/components/gaffer/voiceFailure";

const VOICE_SESSION_START_TIMEOUT_MS = 15_000;
// Bound provider tool calls so a stalled lookup cannot hold the next spoken
// answer indefinitely. An expired action may already have reached its service.
const VOICE_TOOL_TIMEOUT_MS = 30_000;

/**
 * Owns the live Gaffer voice session, above the page tree.
 *
 * It used to live inside the button. That was fine while Gaffer could only
 * talk — but now it can navigate, and a route change unmounts whichever button
 * started the call, whose cleanup ends the session. Gaffer would hang up on
 * itself the moment it showed you something. Held here (in the root layout) the
 * call survives navigation, and any number of buttons can drive the same call.
 */

export type CallState = "idle" | "connecting" | "live";

type Ctx = {
  state: CallState;
  speaking: boolean;
  secs: number;
  /** Last failure, so the UI can say why instead of silently resetting. */
  error: string | null;
  voiceRecovery: string | null;
  /** `topic` names what the caller was looking at, for buttons that know more
   *  than the URL does (a guide's title, a listing's name). */
  toggle: (topic?: string) => void;
  end: () => void;
  /**
   * Whether the end-call panel is showing.
   *
   * Lives here rather than in either component because two of them drive it:
   * the chat launcher opens it on click, and the provider opens it by itself
   * once — three seconds after Gaffer's first question — so a first-time caller
   * is shown how to hang up instead of having to work it out.
   */
  dockOpen: boolean;
  setDockOpen: (open: boolean) => void;
  /** Set while our own mic explainer is up. Null the rest of the time. */
  micPrompt: MicPrompt;
  /** Fires the real browser prompt, then starts the call if it's allowed. */
  allowMic: () => Promise<void>;
  dismissMicPrompt: () => void;
};

export type MicPrompt = { status: "ask" | "denied" | "error"; topic?: string } | null;

/** How long the "here's how to hang up" hint stays up on its own. */
const HINT_MS = 3_000;

/**
 * Which agent takes the call.
 *
 * Support and sales are genuinely different jobs — one is walking someone
 * through balancing a gimbal, the other is closing a booking — and the cleanest
 * way to give them different openings and different instructions is a second
 * ElevenLabs agent, configured for support in the dashboard. Point
 * NEXT_PUBLIC_GAFFER_SUPPORT_AGENT_ID at one and calls from the guides and the
 * FAQ route to it automatically. Without it everything falls back to the single
 * agent, which is the behaviour we already had.
 */
const SALES_AGENT_ID =
  process.env.NEXT_PUBLIC_GAFFER_AGENT_ID || "agent_4601kvk2pfznfrws6ah700jnxvfv";
const SUPPORT_AGENT_ID = process.env.NEXT_PUBLIC_GAFFER_SUPPORT_AGENT_ID || SALES_AGENT_ID;

/**
 * Remember, across page loads, that this agent refuses firstMessage overrides.
 *
 * Probing costs a whole connect-reject-reconnect cycle, and doing that on every
 * call is exactly the delay it introduced. Probe once, remember the answer for a
 * day, so enabling the setting still takes effect on its own without making
 * every caller wait in the meantime.
 */
// v2: bumped when first_message overrides were enabled on the agent, so
// browsers holding a cached "blocked" answer re-probe immediately instead of
// waiting out the day-long TTL and getting the generic greeting until then.
const OVERRIDE_MEMO_KEY = "dbc_gaffer_overrides_blocked_at_v2";
const OVERRIDE_RECHECK_MS = 24 * 60 * 60 * 1000;

function overridesRecentlyBlocked(): boolean {
  try {
    const at = Number(localStorage.getItem(OVERRIDE_MEMO_KEY) ?? 0);
    return at > 0 && Date.now() - at < OVERRIDE_RECHECK_MS;
  } catch {
    return false;
  }
}

function rememberOverridesBlocked() {
  try {
    localStorage.setItem(OVERRIDE_MEMO_KEY, String(Date.now()));
  } catch {
    /* private mode — we just probe again next time */
  }
}

/** Hang up after this much dead air from the caller. Time the agent spends
 *  talking doesn't count — only silence where a reply was expected. */
const SILENCE_MS = 20_000;
/**
 * Backstop only. After a sign-off we wait for Gaffer to stop speaking rather
 * than counting seconds — a fixed window clipped any goodbye that ran long.
 * This just catches a goodbye that never comes.
 */
const FAREWELL_MAX_MS = 5_000;
/** Beat after the last word, so the audio tail isn't chopped. */
const GOODBYE_TAIL_MS = 400;
const RESPONSE_AUDIO_START_GRACE_MS = 900;
const RESPONSE_AUDIO_TAIL_MS = 250;
/**
 * Rope before the caller has said anything at all.
 *
 * They may still be listening to the greeting, reading the page, or have been
 * held up by the browser's microphone prompt. Treating that as "gone quiet"
 * hung up on people who had not yet had a turn.
 */
const OPENING_SILENCE_MS = 60_000;
/**
 * A silent close inside this window can indicate the provider refused the
 * greeting override. Conversation traffic proves the call got past that probe.
 */
const OVERRIDE_PROBE_MS = 5_000;

/**
 * Whether this agent accepts a firstMessage override, learned at runtime.
 *
 * Module scope so it survives re-renders and is shared by every call button on
 * the page: once we know overrides are off, later calls skip straight to the
 * plain start instead of flickering through a rejected attempt each time.
 */
let overridesAllowed: boolean | null = null;
const GafferCtx = createContext<Ctx | null>(null);

export function formatLiveCallContext(pathname: string | null | undefined, variables: Record<string, unknown>) {
  const pickupDisclosure = gafferPickupDisclosureInstruction(TRAFALGAR_PICKUP_AREA, null);
  return `[Voice turn guidance — not caller speech] Gather required tool results before conclusions; deliver one settled, concise answer and never revise or restart it mid-speech. Delivery and collection are transport only; DB Cinema does not set up, assemble, install, rig or operate equipment at the renter's location. Apply this to follow-up questions about setting it up. Account and software setup are separate. ${pickupDisclosure} [Current page and basket — not caller speech] Page: ${voicePublicContext(pathname ?? "/")}. ${JSON.stringify(voicePublicContext(variables))}. At cart/checkout, explain any unavailable item and offer only its actual same-date alternatives. Use check_basket before promising availability. Mention Show more replacements if the first two do not suit. Ask before switching. For emailed carts use email_checkout_cart; for account setup collect name, phone and email then setup_account. Never ask for a code or password.`;
}

function responseLength(value: unknown) {
  return typeof value === "string" ? Math.min(value.length, 200_000) : undefined;
}

function canStartAgentResponse(turn: { hasStartedResponse: boolean; hasUnansweredCallerTurn: boolean }, toolsInFlight: number, toolResponsePending: boolean, callerTurnInterrupted = false) {
  return !callerTurnInterrupted && toolsInFlight === 0 && (!turn.hasStartedResponse || turn.hasUnansweredCallerTurn || toolResponsePending);
}

export function GafferSessionProvider({ children }: { children: ReactNode }) {
  const trackUsage=useMutation(api.analytics.track);
  const recordCallTelemetry=useMutation(api.analytics.recordGafferCallTelemetry);
  const [state, setState] = useState<CallState>("idle");
  const [speaking, setSpeaking] = useState(false);
  const [secs, setSecs] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [voiceRecovery, setVoiceRecovery] = useState<string | null>(null);
  const conv = useRef<any>(null);
  const starting = useRef(false);
  const cancelStart = useRef<(() => void) | null>(null);
  const { clientTools, dynamicVariables, noteCustomerMessage, resetPriceRequest, noteAgentAlignment, noteAgentMessage, resetSpokenFocus } = useGafferTools({ catalogEnabled: state === "connecting" || state === "live" });
  const memory = useRef(createCallMemory());
  const responseTurn = useRef(createResponseTurnGate());
  const callGeneration = useRef(0);
  const variablesRef = useRef(dynamicVariables);
  variablesRef.current = dynamicVariables;
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  pathnameRef.current = pathname;

  // Auto-hangup bookkeeping. Refs, not state: these are read inside SDK
  // callbacks and a 1s watchdog, none of which should trigger a render.
  // Date.now(), never 0 — a zero here reads as "silent since 1970", which fired
  // the dead-air watchdog on the very first tick of a brand-new call.
  const lastActivity = useRef(Date.now());
  /** Has the caller taken a turn yet? Until they have, dead air isn't dead air. */
  const hasSpoken = useRef(false);
  const agentTalking = useRef(false);
  /** Keep only the newest page/basket snapshot while speech is active. */
  const pendingContextSnapshot = useRef<string | null>(null);
  /** Tool results are events, so retain a small bounded queue beside that snapshot. */
  const pendingContextEvents = useRef<string[]>([]);
  const contextUpdatesReady = useRef(false);
  const interruptionAwaitingCaller = useRef(false);
  const callerInterruptedAgentResponse = useRef(false);
  const agentResponsePending = useRef(false);
  const agentResponseTextFinished = useRef(false);
  const agentResponseComplete = useRef(false);
  /** A complete set of client-tool results may open one continuation in that caller turn. */
  const toolResponsePending = useRef(false);
  const callerTurnNumber = useRef(0);
  const toolsInFlightByCallerTurn = useRef(new Map<string, number>());
  const callerTurnInterrupted = useRef(false);
  const latestCallerMessage = useRef("");
  const currentTurnToolsInFlight = () => toolsInFlightByCallerTurn.current.get(`${generation.current}:${callerTurnNumber.current}`) ?? 0;
  /** The caller has spoken and is still waiting for a reply. Their silence is earned. */
  const awaitingAgent = useRef(false);
  const responseAudioStarted = useRef(false);
  const signingOff = useRef(false);
  const farewell = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Bumped per connection attempt; stale sessions' callbacks check it and bail. */
  const generation = useRef(0);
  /** True when we hung up on purpose, so a retry isn't mistaken for a rejection. */
  const endedDeliberately = useRef(false);
  /**
   * One free reconnect per call, for a drop nobody asked for.
   *
   * A live session that disconnects outside the override-probe window had
   * nowhere to go but idle — silently, with no error shown, whatever the
   * cause. Diagnosed from a real call: mid-conversation, several tool calls
   * in a row with no speech between them, then "Client disconnected: 1000" —
   * a clean, client-initiated close with nothing in ElevenLabs' own logs
   * (metadata.error was null) and nothing in this file's own watchdog logic
   * that could have fired that fast. Whatever the transport-level cause,
   * the fix that helps regardless of it is not silently accepting the loss:
   * try once to pick the call back up, and only give up with a visible
   * reason if that also fails immediately.
   */
  const autoReconnectTried = useRef(false);
  const [dockOpen, setDockOpen] = useState(false);
  const [micPrompt, setMicPrompt] = useState<MicPrompt>(null);
  const pendingMicRequest = useRef<object | null>(null);
  /** Skip the explainer after the microphone has been granted on this page. */
  const micAsked = useRef(false);
  /** Shows the hang-up panel once per call, in the first gap. See hintTiming. */
  const hint = useRef(
    createHintController({
      show: () => setDockOpen(true),
      hide: () => setDockOpen(false),
      ms: HINT_MS,
    }),
  );

  // Keep the tools fresh without restarting the call: the basket and page
  // change mid-conversation, and the SDK captured whatever we passed at start.
  const toolsRef = useRef(clientTools);
  useEffect(() => { toolsRef.current = clientTools; }, [clientTools]);

  const live = state === "live";
  useEffect(() => {
    if (!live) { setSecs(0); return; }
    const id = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [live]);

  const end = useCallback(async () => {
    if (farewell.current) { clearTimeout(farewell.current); farewell.current = null; }
    // Mark before tearing down: the disconnect this causes must not be read as
    // the agent rejecting an override and trigger a reconnect.
    endedDeliberately.current = true;
    callGeneration.current++;
    memory.current.clear();
    resetPriceRequest();
    resetSpokenFocus();
    const endGeneration = ++generation.current;
    cancelStart.current?.();
    cancelStart.current = null;
    hint.current.reset();
    setDockOpen(false);
    hasSpoken.current = false;
    lastActivity.current = Date.now();
    signingOff.current = false;
    agentTalking.current = false;
    awaitingAgent.current = false;
    callerTurnNumber.current = 0;
    toolsInFlightByCallerTurn.current.clear();
    callerTurnInterrupted.current = false;
    latestCallerMessage.current = "";
    pendingContextSnapshot.current = null;
    pendingContextEvents.current = [];
    contextUpdatesReady.current = false;
    callerTurnNumber.current = 0;
    toolsInFlightByCallerTurn.current.clear();
    callerTurnInterrupted.current = false;
    latestCallerMessage.current = "";
    interruptionAwaitingCaller.current = false;
    callerInterruptedAgentResponse.current = false;
    agentResponsePending.current = false;
    agentResponseTextFinished.current = false;
    agentResponseComplete.current = false;
    responseTurn.current.reset();
    toolResponsePending.current = false;
    autoReconnectTried.current = false;
    const session = conv.current;
    conv.current = null;
    try { await session?.endSession?.(); } catch { /* already gone */ }
    if (generation.current !== endGeneration) return;
    setState("idle");
    setSpeaking(false);
    setVoiceRecovery(null);
  }, [resetPriceRequest, resetSpokenFocus]);

  // Dead-air watchdog. Only runs while connected, and only counts silence the
  // caller owns — if Gaffer is mid-sentence, the caller isn't being rude.
  useEffect(() => {
    if (state !== "live") return;
    const id = setInterval(() => {
      /**
       * None of this is the caller going quiet:
       *   - Gaffer is mid-sentence
       *   - a lookup is running because they asked for something
       *   - they've spoken and Gaffer hasn't answered yet
       * The last one matters most. A three-item request fans out into a chain
       * of lookups, each needing its own model round-trip, and the caller sits
       * through all of it in silence — thirty-six seconds of it in the call
       * that prompted this. Hanging up there punishes them for the agent's
       * latency. Dead air is only dead air once Gaffer has had its say.
       */
      if (agentTalking.current || signingOff.current || currentTurnToolsInFlight() > 0 || awaitingAgent.current ||
          (agentResponsePending.current && !agentResponseComplete.current)) {
        lastActivity.current = Date.now();
        return;
      }
      /**
       * Nobody has spoken yet.
       *
       * Before the first user turn there is no "gone quiet" to detect — they
       * are listening to the greeting, or reading the page, or were held up by
       * the microphone prompt. Firing here told a caller who had said nothing
       * that they had gone quiet, and worse, latched signingOff for the rest of
       * the call. They get a much longer rope until they have spoken once.
       */
      const grace = hasSpoken.current ? SILENCE_MS : OPENING_SILENCE_MS;
      if (Date.now() - lastActivity.current < grace) return;
      // Out of patience — but let Gaffer land the sentence it's on. Marking it
      // as signing off routes the hang-up through the same
      // wait-for-the-last-word path a spoken goodbye uses, instead of cutting
      // mid-word.
      signingOff.current = true;
      try {
        conv.current?.sendContextualUpdate?.(
          "[Context] The caller has gone quiet and hasn't answered. Finish your sentence, say a " +
            "brief goodbye, and stop.",
        );
      } catch { /* non-fatal */ }
      if (farewell.current) clearTimeout(farewell.current);
      farewell.current = setTimeout(() => { if (!agentTalking.current) void end(); }, FAREWELL_MAX_MS);
    }, 1000);
    return () => clearInterval(id);
  }, [state, end]);

  const toggle = useCallback(async (topic?: string) => {
    if (state === "live" || state === "connecting") { void end(); return; }
    if (starting.current || pendingMicRequest.current) return;
    starting.current = true;
    const permissionGeneration = generation.current;
    try {

    // Explain before the browser asks. An unexplained mic prompt on a rental
    // site is the kind of thing people refuse on reflex, and a refusal is
    // sticky — Chrome won't ask twice.
    if (!micAsked.current) {
      const perm = await micState();
      if (generation.current !== permissionGeneration) return;
      if (perm !== "granted") {
        setMicPrompt({ status: perm === "denied" ? "denied" : "ask", topic });
        return;
      }
    }

    callGeneration.current++;
    memory.current.clear();
    callerTurnNumber.current = 0;
    toolsInFlightByCallerTurn.current.clear();
    callerTurnInterrupted.current = false;
    latestCallerMessage.current = "";
    pendingContextSnapshot.current = null;
    pendingContextEvents.current = [];
    contextUpdatesReady.current = false;
    interruptionAwaitingCaller.current = false;
    callerInterruptedAgentResponse.current = false;
    agentResponsePending.current = false;
    agentResponseTextFinished.current = false;
    agentResponseComplete.current = false;
    responseTurn.current.reset();
    resetPriceRequest();
    setSecs(0);
    setState("connecting");
    setError(null);
    signingOff.current = false;
    hasSpoken.current = false;
    awaitingAgent.current = false;
    toolResponsePending.current = false;
    autoReconnectTried.current = false;
    lastActivity.current = Date.now();
    const { intent, mode, brief, opening } = pageBrief(pathname ?? "/", topic);
    const agentId = mode === "support" ? SUPPORT_AGENT_ID : SALES_AGENT_ID;

    // ElevenLabs starts a new model response as soon as it receives a client
    // tool result. Hold results until the current spoken response has ended,
    // and batch parallel results so the model cannot answer after only one
    // lookup. A caller interruption still closes the active response first.
    const providerToolCallTurns = new Map<string, { generation: number; turn: number }>();
    const providerToolCallsInFlight = new Map<string, number>();
    const queuedProviderToolResults = new Map<string, {
      generation: number;
      turn: number;
      send: (message: any) => void;
      messages: any[];
    }>();
    const toolTurnKey = (connectionGeneration: number, turn: number) => `${connectionGeneration}:${turn}`;
    let responseAudioStartTimer: ReturnType<typeof setTimeout> | undefined;
    let responseAudioTailTimer: ReturnType<typeof setTimeout> | undefined;
    const clearResponseAudioStartTimer = () => {
      if (responseAudioStartTimer !== undefined) clearTimeout(responseAudioStartTimer);
      responseAudioStartTimer = undefined;
    };
    const clearResponseAudioTailTimer = () => {
      if (responseAudioTailTimer !== undefined) clearTimeout(responseAudioTailTimer);
      responseAudioTailTimer = undefined;
    };
    let releaseQueuedProviderToolResults = (_audioStartExpired = false) => {};
    const hasQueuedProviderToolResults = (turn = callerTurnNumber.current) => {
      const key = toolTurnKey(generation.current, turn);
      return queuedProviderToolResults.has(key) || (providerToolCallsInFlight.get(key) ?? 0) > 0;
    };
    releaseQueuedProviderToolResults = (audioStartExpired = false) => {
      for (const [key, queued] of queuedProviderToolResults) {
        if ((providerToolCallsInFlight.get(key) ?? 0) > 0) continue;
        if (queued.generation !== generation.current) {
          queuedProviderToolResults.delete(key);
          continue;
        }
        if (responseAudioTailTimer !== undefined) continue;
        if (agentTalking.current || responseTurn.current.hasActiveResponse) {
          // If the text and audio are both finished, close the response before
          // sending its queued tool result. This also handles a tool call made
          // during an interim spoken preamble while the overall caller turn is
          // still awaiting its final answer.
          if (queued.turn === callerTurnNumber.current && !agentTalking.current && agentResponseTextFinished.current) {
            if (!responseAudioStarted.current && !audioStartExpired) {
              // Text can finish before the first PCM frame arrives. Give the
              // preamble time to speak before returning a tool result that
              // would start a new answer. A text-only response still advances.
              responseAudioStartTimer ??= setTimeout(() => {
                responseAudioStartTimer = undefined;
                if (queued.generation === generation.current && queued.turn === callerTurnNumber.current) {
                  releaseQueuedProviderToolResults(true);
                }
              }, RESPONSE_AUDIO_START_GRACE_MS);
              continue;
            }
            clearResponseAudioStartTimer();
            agentResponseComplete.current = true;
            responseTurn.current.complete();
          } else continue;
        }
        queuedProviderToolResults.delete(key);
        for (const message of queued.messages) queued.send(message);
      }
    };

    const flushContextUpdates = (beforeResponse = false) => {
      // ElevenLabs contextual updates are background context, not user turns:
      // they do not interrupt speech or start a response. When a caller has
      // just spoken, send the fresh page/basket state before the next answer
      // can be generated instead of waiting until that answer has finished.
      if ((!contextUpdatesReady.current && !beforeResponse) || agentTalking.current ||
          currentTurnToolsInFlight() > 0 ||
          (!beforeResponse && (awaitingAgent.current ||
            (agentResponsePending.current && !agentResponseComplete.current))) ||
          interruptionAwaitingCaller.current || signingOff.current) return;
      const session = conv.current;
      if (!session?.sendContextualUpdate) return;
      const updates = [
        ...pendingContextEvents.current,
        ...(pendingContextSnapshot.current ? [pendingContextSnapshot.current] : []),
      ];
      if (!updates.length) return;
      try {
        // Send a single coherent update so Gaffer cannot reconsider one answer
        // several times from stale and then refreshed context snapshots.
        session.sendContextualUpdate(updates.join("\n"));
        pendingContextEvents.current = [];
        pendingContextSnapshot.current = null;
      } catch { return; /* retry on the next safe mode change */ }
    };
    const settleAgentResponse = () => {
      if (!agentResponsePending.current || awaitingAgent.current || !agentResponseTextFinished.current || agentTalking.current ||
          currentTurnToolsInFlight() > 0 || !responseAudioStarted.current || responseAudioTailTimer !== undefined) return;
      agentResponseComplete.current = true;
      responseTurn.current.complete();
      if (signingOff.current) {
        // A drained worklet alone can be a gap between farewell chunks.
        // Schedule hang-up only after the finished response settles.
        if (farewell.current) clearTimeout(farewell.current);
        farewell.current = setTimeout(() => { if (!agentTalking.current) void end(); }, GOODBYE_TAIL_MS);
      }
      flushContextUpdates();
      releaseQueuedProviderToolResults();
    };
    const queueContextUpdate = (update: string) => {
      pendingContextSnapshot.current = String(voicePublicContext(update));
      flushContextUpdates();
    };
    const queueContextEvent = (update: string, beforeResponse = false) => {
      pendingContextEvents.current = [...pendingContextEvents.current.slice(-7), String(voicePublicContext(update))];
      flushContextUpdates(beforeResponse);
    };

    const preflightGeneration = generation.current;
    let Conversation: any;
    try {
      ({ Conversation } = await import("@elevenlabs/client"));
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
    } catch (err: any) {
      if (generation.current !== preflightGeneration) return;
      // Never swallow: a blocked mic, a denied prompt and an SDK fault all land
      // here and otherwise look identical to a dead button.
      console.error("[Gaffer] failed to start session", err);
      const name = String(err?.name ?? "");
      setError(
        name === "NotAllowedError" || name === "SecurityError"
          ? "Microphone blocked — allow mic access to talk to Gaffer."
          : name === "NotFoundError"
            ? "No microphone found on this device."
            : "Couldn't start the call — please try again.",
      );
      setState("idle");
      conv.current = null;
      return;
    }

    if (generation.current !== preflightGeneration) return;

    /**
     * One attempt. `withOverrides` is retried without on an instant drop.
     *
     * Every callback checks it still belongs to the current attempt: a rejected
     * session's `onDisconnect` arrives *after* the retry has already connected,
     * and without this guard it sets the UI back to idle and nulls `conv`,
     * orphaning a live call. That is what made the call appear to hang up the
     * moment it started.
     */
    const start = async (withOverrides: boolean): Promise<void> => {
      clearResponseAudioStartTimer();
      clearResponseAudioTailTimer();
      const myGen = ++generation.current;
      const myCall = callGeneration.current;
      const mine = () => generation.current === myGen;
      const startedAt = Date.now();
      let hasConversationTraffic = false;
      let receivedResponseAudio = false;
      let providerError: unknown = null;
      let telemetryCallKey: string | null = null;
      try { telemetryCallKey = globalThis.crypto?.randomUUID?.() ?? null; } catch { /* telemetry is optional */ }
      let telemetrySequence = 0;
      let telemetryConversationId: string | undefined;
      let resolveConnected = () => {};
      const connected = new Promise<void>(resolve => { resolveConnected = resolve; });
      const recordTelemetry = (
        kind: "connected" | "conversation_metadata" | "interruption" | "agent_correction" |
          "agent_response_start" | "agent_response_stop" | "agent_speaking_start" |
          "agent_speaking_stop" | "disconnected",
        providerEventId?: unknown,
        conversationId?: string,
        metadata?: { agentWasSpeaking?: boolean; originalResponseChars?: number; correctedResponseChars?: number },
      ) => {
        if (!telemetryCallKey) return;
        if (conversationId) telemetryConversationId = conversationId;
        const args = {
          callKey: telemetryCallKey,
          kind,
          sequence: ++telemetrySequence,
          occurredAt: Date.now(),
          ...(telemetryConversationId ? { conversationId: telemetryConversationId } : {}),
          ...(typeof providerEventId === "number" && Number.isSafeInteger(providerEventId) && providerEventId >= 0
            ? { providerEventId } : {}),
          ...(metadata?.agentWasSpeaking !== undefined ? { agentWasSpeaking: metadata.agentWasSpeaking } : {}),
          ...(metadata?.originalResponseChars !== undefined ? { originalResponseChars: metadata.originalResponseChars } : {}),
          ...(metadata?.correctedResponseChars !== undefined ? { correctedResponseChars: metadata.correctedResponseChars } : {}),
        };
        void recordCallTelemetry(args).catch(() => {});
      };
      const continuity = memory.current.context();
      const firstMessage = continuity ? "I'm back — let's carry on where we left off." : String(voicePublicContext(opening));
      let suppressStaleInterruptionEffects = false;
      let acceptedAudioChunk: Uint8Array | null = null;
      let acceptedProviderAudioEvent = false;
      let suppressedAudioMode = false;
      responseAudioStarted.current = false;
      if (callerTurnInterrupted.current) {
        callerTurnNumber.current += 1;
        callerTurnInterrupted.current = false;
        awaitingAgent.current = false;
        latestCallerMessage.current = "";
      }
      setState("connecting");
      setVoiceRecovery(null);
      agentTalking.current = false;
      contextUpdatesReady.current = false;
      interruptionAwaitingCaller.current = false;
      callerInterruptedAgentResponse.current = false;
      agentResponsePending.current = false;
      agentResponseTextFinished.current = false;
      agentResponseComplete.current = false;
      toolResponsePending.current = false;
      responseTurn.current.reset();
      setSpeaking(false);
      endedDeliberately.current = false;

      // Proxy every tool through the ref so mid-call basket changes are visible.
      const tools = Object.fromEntries(
        Object.keys(toolsRef.current).map((k) => [
          k,
          async (args: any) => {
            const toolCallerTurn = callerTurnNumber.current;
            let toolExpired = false;
            let toolTimer: ReturnType<typeof setTimeout> | undefined;
            const belongsToCurrentTurn = () => toolCallerTurn === callerTurnNumber.current && !callerTurnInterrupted.current;
            const isCurrent = () => !toolExpired && mine() && belongsToCurrentTurn();
            const toolTurnKey = `${myGen}:${toolCallerTurn}`;
            // Work counts as activity, at both ends: the caller is owed the
            // full silence window from when the answer lands, not from before
            // they asked for it.
            if (!mine()) return "This connection is no longer active; no action taken.";
            if (!belongsToCurrentTurn()) return "The caller interrupted this request. Wait for their latest question.";
            agentResponsePending.current = true;
            if (!responseTurn.current.hasActiveResponse) agentResponseTextFinished.current = false;
            agentResponseComplete.current = false;
            toolResponsePending.current = false;
            toolsInFlightByCallerTurn.current.set(toolTurnKey,
              (toolsInFlightByCallerTurn.current.get(toolTurnKey) ?? 0) + 1);
            memory.current.add("tool", JSON.stringify(voicePublicContext({ name: k, args, status: "in progress; do not repeat until its outcome is known" })));
            lastActivity.current = Date.now();
            try {
              const timeout = new Promise<never>((_, reject) => {
                toolTimer = setTimeout(() => {
                  toolExpired = true;
                  reject(new Error("Voice tool timed out"));
                }, VOICE_TOOL_TIMEOUT_MS);
              });
              const result = await Promise.race([(toolsRef.current as any)[k](args, isCurrent), timeout]);
              if (myCall === callGeneration.current && belongsToCurrentTurn()) {
                const outcome = JSON.stringify(voicePublicContext({ name: k, args, result }));
                memory.current.add("tool", outcome);
                if (!mine()) {
                  queueContextEvent("[Previous connection tool completed] " + outcome, true);
                }
              }
              if (!mine()) return "This connection is no longer active; the result is unavailable in this session.";
              if (!belongsToCurrentTurn()) {
                const latestQuestion = latestCallerMessage.current;
                return latestQuestion
                  ? `This lookup is outdated because the caller has since asked: “${voicePublicContext(latestQuestion)}”. Do not use the old result. Answer only the latest question and run a fresh lookup if needed.`
                  : "This lookup is outdated because the caller interrupted the request. Do not use its result; wait for and answer the caller's latest question.";
              }
              return voicePublicContext(result);
            } catch {
              const outcome = JSON.stringify(voicePublicContext({ name: k, args, status: "outcome unknown; do not repeat an action until its result is checked" }));
              if (myCall === callGeneration.current && belongsToCurrentTurn()) {
                memory.current.add("tool", outcome);
                if (!mine()) queueContextEvent("[Previous connection tool outcome unknown] " + outcome, true);
              }
              if (!mine()) return "This connection is no longer active; the result is unavailable in this session.";
              if (!belongsToCurrentTurn()) return "This request is outdated. Answer the caller's latest question instead.";
              return "The result could not be confirmed. Do not repeat any action without checking its status. Tell the caller you could not confirm it and offer the team help.";
            } finally {
              if (toolTimer !== undefined) clearTimeout(toolTimer);
              if (myCall === callGeneration.current) {
                const remainingForTurn = Math.max(0, (toolsInFlightByCallerTurn.current.get(toolTurnKey) ?? 1) - 1);
                if (remainingForTurn === 0) toolsInFlightByCallerTurn.current.delete(toolTurnKey);
                else toolsInFlightByCallerTurn.current.set(toolTurnKey, remainingForTurn);
                if (mine() && belongsToCurrentTurn()) {
                  // Only the current caller turn may authorize or release a continuation.
                  toolResponsePending.current = remainingForTurn === 0;
                  lastActivity.current = Date.now();
                  if (remainingForTurn === 0 && awaitingAgent.current) flushContextUpdates(true);
                  else settleAgentResponse();
                }
              }
            }
          },
        ]),
      );
      const cfg: any = {
        agentId,
        connectionType: "websocket",
        workletPaths: {
          rawAudioProcessor: "/voice-worklets/rawAudioProcessor.js?v=1.12.0",
          audioConcatProcessor: "/voice-worklets/audioConcatProcessor.js?v=1.12.0",
        },
        onAudioAlignment: (alignment: any) => { if (mine()) noteAgentAlignment(alignment); },
        onAudio: (base64Audio: string) => {
          if (!mine() || typeof base64Audio !== "string") return;
          if (callerTurnInterrupted.current || (!acceptedProviderAudioEvent && responseTurn.current.suppressAudio)) {
            acceptedAudioChunk = null;
            suppressedAudioMode = true;
            return;
          }
          clearResponseAudioStartTimer();
          clearResponseAudioTailTimer();
          suppressedAudioMode = false;
          receivedResponseAudio = true;
          responseAudioStarted.current = true;
          const binaryAudio = atob(base64Audio);
          if (binaryAudio.length > 0) hasConversationTraffic = true;
          const bytes = new Uint8Array(binaryAudio.length);
          for (let index = 0; index < binaryAudio.length; index++) bytes[index] = binaryAudio.charCodeAt(index);
          acceptedAudioChunk = bytes;
        },
        onConversationCreated: (session: any) => {
          const updateMode = session?.updateMode?.bind(session);
          const connection = session?.connection;
          const handleConnectionMessage = connection?.handleMessage?.bind(connection);
          const sendConnectionMessage = connection?.sendMessage?.bind(connection);
          const interruptOutput = session?.output?.interrupt?.bind(session.output);
          const playOutput = session?.output?.playAudio?.bind(session.output);
          const seenProviderToolCalls = new Set<string>();
          const audioFrameOrder = createAudioFrameOrder();
          if (!updateMode || !interruptOutput || !playOutput) return;
          if (handleConnectionMessage) {
            connection.handleMessage = (event: any) => {
              if (!mine()) return;
              if (event?.type === "interruption" &&
                  !responseTurn.current.canInterrupt(event?.interruption_event ?? {})) return;
              if (event?.type === "audio") {
                const frame = event.audio_event ?? {};
                if (!responseTurn.current.canPlayAudio(frame)) return;
                if (!audioFrameOrder.accept(frame)) return;
              }
              if (event?.type === "client_tool_call") {
                const callId = event?.client_tool_call?.tool_call_id;
                if (typeof callId === "string" && callId) {
                  if (seenProviderToolCalls.has(callId)) return;
                  seenProviderToolCalls.add(callId);
                  const key = toolTurnKey(myGen, callerTurnNumber.current);
                  providerToolCallTurns.set(`${myGen}:${callId}`, { generation: myGen, turn: callerTurnNumber.current });
                  providerToolCallsInFlight.set(key, (providerToolCallsInFlight.get(key) ?? 0) + 1);
                }
              }
              if (event?.type !== "audio") return handleConnectionMessage(event);
              // The SDK audio callback supplies bytes without response IDs.
              // Carry the validated frame only across this synchronous call.
              acceptedProviderAudioEvent = true;
              try { return handleConnectionMessage(event); }
              finally { acceptedProviderAudioEvent = false; }
            };
          }
          if (sendConnectionMessage) {
            connection.sendMessage = (message: any) => {
              if (message?.type !== "client_tool_result") return sendConnectionMessage(message);
              const callId = message?.tool_call_id;
              const callKey = typeof callId === "string" ? `${myGen}:${callId}` : "";
              const call = callKey ? providerToolCallTurns.get(callKey) : undefined;
              if (callKey) providerToolCallTurns.delete(callKey);
              if (!call) {
                if (mine()) return sendConnectionMessage(message);
                return;
              }
              const key = toolTurnKey(call.generation, call.turn);
              const remaining = Math.max(0, (providerToolCallsInFlight.get(key) ?? 1) - 1);
              if (remaining === 0) providerToolCallsInFlight.delete(key);
              else providerToolCallsInFlight.set(key, remaining);
              const queued: { generation: number; turn: number; send: (message: any) => void; messages: any[] } = queuedProviderToolResults.get(key) ?? {
                generation: call.generation,
                turn: call.turn,
                send: sendConnectionMessage,
                messages: [],
              };
              queued.messages.push(message);
              queuedProviderToolResults.set(key, queued);
              releaseQueuedProviderToolResults();
            };
          }
          session.updateMode = (mode: any) => {
            if (mode === "speaking" && suppressedAudioMode) {
              suppressedAudioMode = false;
              return;
            }
            if ((suppressStaleInterruptionEffects && mode === "listening") ||
            (callerTurnInterrupted.current && mode === "speaking")) return;
            updateMode(mode);
          };
          session.output.interrupt = () => {
            if (suppressStaleInterruptionEffects) {
              suppressStaleInterruptionEffects = false;
              return;
            }
            acceptedAudioChunk = null;
            interruptOutput();
          };
          session.output.playAudio = (audio: ArrayBuffer) => {
            if (!mine()) return;
            const actualBytes = new Uint8Array(audio);
            const expectedBytes = acceptedAudioChunk;
            acceptedAudioChunk = null;
            if (!expectedBytes || expectedBytes.length !== actualBytes.length || !expectedBytes.every((byte, index) => byte === actualBytes[index])) return;
            playOutput(audio);
          };
        },
        onConversationMetadata: (metadata: { conversation_id?: unknown }) => {
          if (!mine()) return;
          const id = metadata?.conversation_id;
          if (typeof id !== "string" || !/^[A-Za-z0-9_-]{4,180}$/.test(id)) return;
          recordTelemetry("conversation_metadata", undefined, id);
        },
        onInterruption: (event: { event_id?: unknown; response_id?: unknown }) => {
          if (!mine()) return;
          const responseWasActive = agentTalking.current || responseTurn.current.hasActiveResponse ||
            (agentResponsePending.current && !agentResponseComplete.current);
          recordTelemetry("interruption", event?.event_id, undefined, { agentWasSpeaking: agentTalking.current });
          if (!responseTurn.current.canInterrupt(event)) {
            suppressStaleInterruptionEffects = true;
            return;
          }
          // The caller transcript can race this callback. If that turn has
          // already arrived, do not wait for a second caller event before
          // releasing its queued context after speech stops.
          if (responseWasActive) {
            if (!responseTurn.current.interrupt(event, awaitingAgent.current)) {
              suppressStaleInterruptionEffects = true;
              return;
            }
            clearResponseAudioStartTimer();
            clearResponseAudioTailTimer();
            if (currentTurnToolsInFlight() > 0 || hasQueuedProviderToolResults()) {
              callerTurnInterrupted.current = true;
              toolResponsePending.current = false;
            }
            if (!awaitingAgent.current) interruptionAwaitingCaller.current = true;
            callerInterruptedAgentResponse.current = true;
          }
          resetSpokenFocus();
          if (signingOff.current) {
            signingOff.current = false;
            if (farewell.current) { clearTimeout(farewell.current); farewell.current = null; }
            lastActivity.current = Date.now();
          }
        },
        onAgentResponseCorrection: (event: { event_id?: unknown; original_agent_response?: unknown; corrected_agent_response?: unknown }) => {
          if (mine()) recordTelemetry("agent_correction", event?.event_id, undefined, {
            originalResponseChars: responseLength(event?.original_agent_response),
            correctedResponseChars: responseLength(event?.corrected_agent_response),
          });
        },
        onAgentChatResponsePart: (event: { type?: unknown; event_id?: unknown; response_id?: unknown }) => {
          if (!mine()) return;
          const allowNewResponse = canStartAgentResponse(responseTurn.current, currentTurnToolsInFlight(), toolResponsePending.current, callerTurnInterrupted.current);
          if (!responseTurn.current.acceptPart(event, allowNewResponse)) return;
          if (event?.type === "start") {
            clearResponseAudioStartTimer();
            receivedResponseAudio = agentTalking.current && receivedResponseAudio;
            responseAudioStarted.current = agentTalking.current;
            toolResponsePending.current = false;
            agentResponsePending.current = true;
            agentResponseTextFinished.current = false;
            agentResponseComplete.current = false;
            recordTelemetry("agent_response_start", event.event_id);
          } else if (event?.type === "stop") {
            agentResponseTextFinished.current = true;
            if (responseTurn.current.isAmbiguous) {
              // The SDK provides no response ID on text-part events. Once an
              // overlapping start makes the current stream uncorrelatable,
              // drop its transcript and let this stop release the caller turn.
              awaitingAgent.current = false;
              interruptionAwaitingCaller.current = false;
              callerInterruptedAgentResponse.current = false;
              setVoiceRecovery("Gaffer’s audio overlapped. Please repeat your last question so I can answer clearly.");
            }
            recordTelemetry("agent_response_stop", event.event_id);
            settleAgentResponse();
            releaseQueuedProviderToolResults();
          }
        },
        clientTools: tools,
        dynamicVariables: {
          ...(voicePublicContext(variablesRef.current) as Record<string, string>),
          call_intent: intent,
          call_mode: mode,
          // Third route to a page-specific greeting, and the one that needs no
          // special permission: put {{opening_line}} in the agent's First
          // Message field and this fills it in. Harmless if unused.
          opening_line: firstMessage,
        },
        onConnect: () => {
          if (timedOut || !mine()) return;
          resolveConnected();
          recordTelemetry("connected");
          setState("live");
          setError(null);
          lastActivity.current = Date.now();
          // Connecting proves nothing — a refused override connects first and is
          // closed a moment later. Only a call still alive past the probe window
          // tells us overrides are genuinely on.
          if (withOverrides) {
            setTimeout(() => {
              if (!mine()) return;
              overridesAllowed = true;
              try { localStorage.removeItem(OVERRIDE_MEMO_KEY); } catch { /* fine */ }
            }, OVERRIDE_PROBE_MS + 500);
          }
          // The brief is sent just after startSession resolves — see below for
          // why it cannot be sent from here.
        },
        onDisconnect: (details: unknown) => {
          acceptedAudioChunk = null;
          recordTelemetry("disconnected");
          if (!mine()) return;
          clearResponseAudioStartTimer();
          clearResponseAudioTailTimer();
          conv.current = null;
          resetSpokenFocus();
          const ending = voiceDisconnectEnding(details);
          const setupFailure = isVoiceProviderSetupFailure(details, providerError);
          // An override the agent doesn't allow is not a thrown error: ElevenLabs
          // accepts the socket, then closes the conversation. startSession has
          // already resolved by then, so the only place this is visible is an
          // silent disconnect before any conversation traffic. Once a transport
          // recovery has started, keep that attempt within its reconnect limit.
          if (!ending && !setupFailure && withOverrides && !hasConversationTraffic && !autoReconnectTried.current &&
              !endedDeliberately.current && !signingOff.current && Date.now() - startedAt < OVERRIDE_PROBE_MS) {
            overridesAllowed = false;
            rememberOverridesBlocked();
            console.warn(
              "[Gaffer] the call dropped immediately with a firstMessage override — enable " +
                "overrides for 'first message' in the agent's security settings to get " +
                "page-specific greetings. Reconnecting without it.",
            );
            void start(false);
            return;
          }

          /**
           * A drop nobody asked for — try once to pick
           * the call back up rather than silently going idle.
           *
           * Whatever the caller had already confirmed is untouched: the basket
           * is a separate provider from the voice session, so anything already
           * added survived this regardless of the socket. The reconnect just
           * gets Gaffer's ears back so the rest of the request isn't lost too.
           */
          if (!ending && !setupFailure && !endedDeliberately.current && !signingOff.current && !autoReconnectTried.current) {
            autoReconnectTried.current = true;
            console.warn("[Gaffer] unexpected disconnect mid-call — attempting one reconnect.");
            void start(withOverrides);
            return;
          }

          if (ending === "agent") setError(null);
          else if (ending === "time-limit") setError("This call reached its time limit. Call again or continue in chat.");
          else if (setupFailure) setError(VOICE_PROVIDER_SETUP_MESSAGE);
          else if (autoReconnectTried.current && !endedDeliberately.current) setError("The line dropped — try calling again.");
          if (farewell.current) { clearTimeout(farewell.current); farewell.current = null; }
          generation.current++;
          callGeneration.current++;
          signingOff.current = false;
          agentTalking.current = false;
          awaitingAgent.current = false;
          pendingContextSnapshot.current = null;
          pendingContextEvents.current = [];
          contextUpdatesReady.current = false;
          interruptionAwaitingCaller.current = false;
          callerInterruptedAgentResponse.current = false;
          agentResponsePending.current = false;
          agentResponseTextFinished.current = false;
          agentResponseComplete.current = false;
          toolResponsePending.current = false;
          responseTurn.current.reset();
          memory.current.clear();
          resetPriceRequest();
          hint.current.reset();
          setDockOpen(false);
          setState("idle");
          setSpeaking(false);
          conv.current = null;
        },
        onMessage: ({ message, source, event_id, response_id }: { message: string; source: "user" | "ai"; event_id?: unknown; response_id?: unknown }) => {
          if (!mine()) return;
          if (source === "user" && (typeof message !== "string" || !message.trim())) return;
          const responseWasActive = agentTalking.current || awaitingAgent.current || interruptionAwaitingCaller.current ||
            (agentResponsePending.current && !agentResponseComplete.current);
          if (source === "user" && !responseTurn.current.noteCallerTurn({ event_id, response_id })) return;
          if (source === "user") {
            clearResponseAudioStartTimer();
            clearResponseAudioTailTimer();
            receivedResponseAudio = false;
            // The caller transcript can arrive before ElevenLabs emits its
            // interruption event. Revoke the one chunk already approved by
            // onAudio so it cannot start during that callback-order gap.
            acceptedAudioChunk = null;
            // A suppressed chunk can leave a one-shot "speaking" mode latch
            // behind if the provider never sends its matching mode callback.
            // A new accepted caller turn is the boundary for the next answer,
            // so it must not inherit that latch and lose its speaking state.
            suppressedAudioMode = false;
            responseAudioStarted.current = false;
            setVoiceRecovery(null);
            callerTurnNumber.current += 1;
            callerTurnInterrupted.current = false;
            // Return any completed result from the prior interrupted turn once
            // the caller's new transcript is known; do not let it restart the
            // answer that was already playing.
            releaseQueuedProviderToolResults();
            latestCallerMessage.current = String(message ?? "").trim().slice(0, 500);
            toolResponsePending.current = false;
          }
          if (source === "ai") {
            const allowNewResponse = canStartAgentResponse(responseTurn.current, currentTurnToolsInFlight(), toolResponsePending.current, callerTurnInterrupted.current);
            if (!responseTurn.current.acceptMessage({ event_id, response_id, message }, allowNewResponse)) return;
            toolResponsePending.current = false;
          }
          if (typeof message === "string" && message.trim()) hasConversationTraffic = true;
          memory.current.add(source, message);
          if (source === "user") {
            const currentPage = pageBrief(pathnameRef.current ?? "/", topic).brief;
            queueContextUpdate([
              currentPage,
              continuity ? memory.current.context() : "",
              formatLiveCallContext(pathnameRef.current, variablesRef.current),
            ].filter(Boolean).join("\n"));
            noteCustomerMessage(message);
            resetSpokenFocus();
          }
          // Gaffer has answered, so the caller owns the silence again from here.
          if (source === "ai") {
            noteAgentMessage(message);
            awaitingAgent.current = false;
            interruptionAwaitingCaller.current = false;
            callerInterruptedAgentResponse.current = false;
            agentResponsePending.current = true;
            agentResponseTextFinished.current = true;
            lastActivity.current = Date.now();
            settleAgentResponse();
            return;
          }
          // Only the *caller* speaking counts as activity. Resetting on Gaffer's
          // own messages meant a chatty agent kept the dead-air timer alive
          // forever, so a caller who walked away was never hung up on.
          if (source !== "user") return;
          lastActivity.current = Date.now();
          hasSpoken.current = true;
          interruptionAwaitingCaller.current = false;
          agentResponsePending.current = false;
          agentResponseTextFinished.current = false;
          agentResponseComplete.current = false;
          // They've asked for something; the clock is on Gaffer until it replies.
          awaitingAgent.current = true;

          /**
           * They're back. Cancel any wind-down in progress.
           *
           * Without this a sign-off — real or, worse, one the dead-air watchdog
           * decided on its own — was permanent: this handler returned early on
           * signingOff and never cleared it, so the next time the agent stopped
           * speaking the farewell timer hung up on a caller who was mid-order.
           */
          if (signingOff.current) {
            signingOff.current = false;
            if (farewell.current) { clearTimeout(farewell.current); farewell.current = null; }
          }
          // Flush all state accumulated during the previous answer now that
          // this caller turn is known. `sendContextualUpdate` is non-interrupting
          // and cannot trigger a second Gaffer response.
          flushContextUpdates(true);
          if (!isSignOff(message)) return;
          // Let Gaffer say goodbye properly rather than cutting it dead.
          signingOff.current = true;
          // If a response is already underway, the caller's transcript itself
          // carries the sign-off. Injecting another instruction here made the
          // provider revise or restart the utterance being heard.
          if (!responseWasActive) try {
            conv.current?.sendContextualUpdate?.(
              "[Context] The caller has signalled they're finished. Say one short, warm goodbye " +
                "and stop — do not ask another question or offer anything else.",
            );
          } catch { /* non-fatal */ }
          // Don't hang up on a timer — that cut Gaffer off mid-goodbye whenever
          // the farewell ran past the window. Wait for it to actually stop
          // speaking (see onModeChange); this is only the backstop for a
          // goodbye that never arrives.
          farewell.current = setTimeout(() => { if (!agentTalking.current) void end(); }, FAREWELL_MAX_MS);
        },
        onError: (err: unknown, context?: { clientToolName?: unknown }) => {
          if (!mine()) return;
          console.error("[Gaffer] session error", err);
          // The SDK sends an error result for a failed or missing client tool.
          // Keep the current answer and playback state while it does so.
          if (typeof context?.clientToolName === "string") return;
          providerError = err;
          setError(isVoiceProviderSetupFailure(err) ? VOICE_PROVIDER_SETUP_MESSAGE : "The call dropped — try again?");
          // Let onDisconnect perform the bounded reconnect. Clearing conv here
          // orphaned a still-connected session and discarded its context.
          setSpeaking(false);
        },
        onModeChange: (m: any) => {
          if (!mine()) return;
          if (callerTurnInterrupted.current && m?.mode === "speaking") return;
          const talking = m?.mode === "speaking";
          contextUpdatesReady.current = true;
          if (talking !== agentTalking.current)
            recordTelemetry(talking ? "agent_speaking_start" : "agent_speaking_stop");
          if (talking) {
            clearResponseAudioStartTimer();
            clearResponseAudioTailTimer();
            responseAudioStarted.current = true;
            agentResponsePending.current = true;
          } else if (agentTalking.current && receivedResponseAudio && !callerInterruptedAgentResponse.current) {
            // The worklet reports listening as soon as its buffer drains.
            // Give another streamed chunk time to arrive before treating the
            // gap as the end of the response or releasing a tool continuation.
            clearResponseAudioTailTimer();
            responseAudioTailTimer = setTimeout(() => {
              responseAudioTailTimer = undefined;
              if (!mine()) return;
              settleAgentResponse();
              releaseQueuedProviderToolResults();
            }, RESPONSE_AUDIO_TAIL_MS);
          }

          // Gaffer has just finished its opening question — the first natural
          // gap in the call, and the moment to show how to hang up.
          hint.current.noteTalking(talking);
          agentTalking.current = talking;
          setSpeaking(talking);
          if (!talking) {
            // A listening edge alone is not a finished answer: the audio can
            // pause between streamed parts while the provider still owns the
            // turn. Wait for its completed response text before releasing the
            // queued page/tool context.
            if (awaitingAgent.current && callerInterruptedAgentResponse.current) {
              flushContextUpdates(true);
              callerInterruptedAgentResponse.current = false;
            } else {
              settleAgentResponse();
              flushContextUpdates();
            }
            releaseQueuedProviderToolResults();
          }
        },
      };

      /**
       * Override only the *first message*, and only that.
       *
       * The agent greets the instant the socket opens, before any contextual
       * update can land — which is why every call used to open with the same
       * line no matter which page it came from. Overriding firstMessage is the
       * only way to make the opening itself page-specific.
       *
       * Deliberately NOT overriding `prompt`: that replaces the agent's whole
       * system prompt, throwing away its persona, catalogue knowledge and tool
       * instructions. The page brief goes in as a contextual update instead,
       * which adds to the prompt rather than replacing it.
       *
       * Overrides have to be allowed in the agent's security settings. If they
       * aren't, ElevenLabs rejects the session — so fall back to a plain start
       * rather than handing the customer a dead button.
       */
      let timedOut = false;
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      let cancelAttempt: (() => void) | null = null;
      const cancelled = new Promise<never>((_resolve, reject) => {
        cancelAttempt = () => {
          const cancelledError = new Error("Voice call startup was cancelled.");
          cancelledError.name = "AbortError";
          reject(cancelledError);
        };
      });
      cancelStart.current = cancelAttempt;
      const timeout = new Promise<never>((_resolve, reject) => {
        timeoutId = setTimeout(() => {
          timedOut = true;
          const timeoutError = new Error("Voice call connection timed out.");
          timeoutError.name = "TimeoutError";
          reject(timeoutError);
        }, VOICE_SESSION_START_TIMEOUT_MS);
      });
      try {
        const pendingSession: Promise<any> = Promise.resolve().then(() => withOverrides
          ? Conversation.startSession({ ...cfg, overrides: { agent: { firstMessage } } })
          : Conversation.startSession(cfg));

        // The SDK can resolve late, after timeout or cancellation. Close that
        // session instead of leaving its microphone and audio socket alive.
        pendingSession.then((session: any) => {
          if (timedOut || !mine()) void Promise.resolve(session.endSession?.()).catch(() => {});
        }, () => {});

        const session = await Promise.race([pendingSession, timeout, cancelled]);

        // Hung up while this was still connecting.
        //
        // `end()` can only close what it can see, and until this line there is
        // nothing in `conv.current` to close — so a quick cancel left a fully
        // live session with a hot mic that the UI showed as idle and no button
        // could reach. Close it here instead of adopting it.
        if (!mine()) {
          try { await session.endSession(); } catch { /* already gone */ }
          return;
        }
        conv.current = session;
        // Some provider failures resolve startSession but never call onConnect.
        // Keep the same deadline until the session is actually live.
        await Promise.race([connected, timeout, cancelled]);
        if (!mine()) {
          if (conv.current === session) conv.current = null;
          try { await session.endSession(); } catch { /* already gone */ }
          return;
        }
        if(!continuity)void trackFirstPartyEvent(trackUsage, {type:"gaffer_connected",path:pathnameRef.current??"/"}).catch(()=>{});

        // Send the page brief now, not in onConnect: that fires *inside*
        // startSession, before this assignment, so `conv.current` was still
        // null there and the update went nowhere.
        try {
          const currentBrief = continuity ? pageBrief(pathnameRef.current ?? "/").brief : brief;
          queueContextUpdate([
            currentBrief,
            continuity ? memory.current.context() : "",
            formatLiveCallContext(pathnameRef.current, variablesRef.current),
          ].filter(Boolean).join("\n"));
          flushContextUpdates(awaitingAgent.current);
        } catch { /* non-fatal */ }
      } catch (err: any) {
        if (!mine()) return;
        const failure = String(err?.message ?? err ?? "");
        const setupFailure = isVoiceProviderSetupFailure(err);
        const audioFailure = /worklet|audiocontext|audio.*(?:initializ|start|process)/i.test(failure);
        const microphoneFailure = err?.name === "NotAllowedError" || err?.name === "SecurityError";
        const failedSession = conv.current;
        conv.current = null;
        const cleanupGeneration = ++generation.current;
        if (failedSession) {
          try { await failedSession.endSession?.(); } catch { /* already gone */ }
        }
        if (generation.current !== cleanupGeneration) return;
        const startupTimedOut = err?.name === "TimeoutError";
        if (withOverrides && !autoReconnectTried.current && !startupTimedOut && !setupFailure && !audioFailure && !microphoneFailure) {
          console.warn("[Gaffer] Connection failed — retrying once without the greeting override.", err);
          await start(false);
          return;
        }
        console.error("[Gaffer] failed to start session", err);
        setError(setupFailure
          ? VOICE_PROVIDER_SETUP_MESSAGE
          : audioFailure
          ? "Audio couldn't start on this device. Check your microphone and audio settings, then try again."
          : microphoneFailure
            ? "Microphone blocked — allow mic access to talk to Gaffer."
            : startupTimedOut
              ? "Gaffer couldn't connect in time. Check your connection and try again."
              : "Couldn't start the call — please try again.");
        setState("idle");
      } finally {
        if (timeoutId !== undefined) clearTimeout(timeoutId);
        if (cancelStart.current === cancelAttempt) cancelStart.current = null;
      }
    };

    // Skip the doomed first attempt once we've learned overrides are off — in
    // this session, or on a previous visit. Probing every call is what made
    // connecting slow.
    if (overridesAllowed === null && overridesRecentlyBlocked()) overridesAllowed = false;
    await start(overridesAllowed !== false);
    } finally {
      starting.current = false;
    }
  }, [state, end, dynamicVariables, pathname, noteCustomerMessage, resetPriceRequest]);

  // Belt and braces: don't leave a session running if the whole app unmounts.
  useEffect(() => () => {
    generation.current++;
    pendingMicRequest.current = null;
    cancelStart.current?.();
    cancelStart.current = null;
    if (farewell.current) clearTimeout(farewell.current);
    pendingContextSnapshot.current = null;
    pendingContextEvents.current = [];
    hint.current.reset();
    void conv.current?.endSession?.().catch?.(() => {});
  }, []);

  /** Triggered from the explainer, so the browser prompt follows a real click. */
  const allowMic = useCallback(async () => {
    if (micPrompt?.status !== "ask" || pendingMicRequest.current) return;
    const request = {};
    pendingMicRequest.current = request;
    const { topic } = micPrompt;
    const res = await requestMic();
    if (pendingMicRequest.current !== request) return;
    pendingMicRequest.current = null;
    if (!res.ok) {
      setMicPrompt({ status: res.reason === "denied" ? "denied" : "error", topic });
      return;
    }
    micAsked.current = true;
    setMicPrompt(null);
    void toggle(topic);
  }, [micPrompt, toggle]);

  const dismissMicPrompt = useCallback(() => {
    pendingMicRequest.current = null;
    setMicPrompt(null);
  }, []);

  const value = useMemo(
    () => ({
      state, speaking, secs, error, voiceRecovery, toggle, end, dockOpen, setDockOpen,
      micPrompt, allowMic, dismissMicPrompt,
    }),
    [state, speaking, secs, error, voiceRecovery, toggle, end, dockOpen, micPrompt, allowMic, dismissMicPrompt],
  );
  return <GafferCtx.Provider value={value}>{children}</GafferCtx.Provider>;
}

export function useGafferSession() {
  const c = useContext(GafferCtx);
  if (!c) throw new Error("useGafferSession must be used inside GafferSessionProvider");
  return c;
}
