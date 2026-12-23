const { proposedAgentTurnBehavior } = require("./gafferVoiceTurnSettings.cjs");

function attachedToolIds(prompt = {}) {
  const ids = new Set(Array.isArray(prompt.tool_ids) ? prompt.tool_ids.filter(id => typeof id === "string") : []);
  for (const tool of Array.isArray(prompt.tools) ? prompt.tools : []) {
    const id = tool?.tool_id ?? tool?.id;
    if (typeof id === "string") ids.add(id);
  }
  return [...ids].sort();
}

async function syncGafferVoiceAgentPrompt({
  agentId,
  apiKey,
  prompt,
  turnSettings = proposedAgentTurnBehavior,
  apply = false,
  fetchImpl = fetch,
}) {
  if (typeof agentId !== "string" || !agentId.trim()) throw new Error("A Gaffer voice agent ID is required.");
  if (typeof apiKey !== "string" || !apiKey.trim()) throw new Error("An ElevenLabs API key is required.");
  if (typeof prompt !== "string" || !prompt.trim()) throw new Error("The reviewed Gaffer prompt is required.");
  if (!turnSettings || !["normal", "eager", "patient"].includes(turnSettings.turn_eagerness) || typeof turnSettings.speculative_turn !== "boolean") {
    throw new Error("Reviewed Gaffer turn-taking settings are invalid.");
  }

  const url = `https://api.elevenlabs.io/v1/convai/agents/${encodeURIComponent(agentId)}`;
  const request = async (method = "GET", body) => {
    const response = await fetchImpl(url, {
      method,
      headers: { "xi-api-key": apiKey, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error(`ElevenLabs ${method} failed with HTTP ${response.status}.`);
    return response.json();
  };

  const before = await request();
  const config = before?.conversation_config ?? {};
  const originalPrompt = config?.agent?.prompt?.prompt ?? "";
  const originalToolIds = attachedToolIds(config?.agent?.prompt);
  const originalTurn = config?.turn ?? {};
  const currentTurn = {
    turn_eagerness: originalTurn.turn_eagerness ?? null,
    speculative_turn: originalTurn.speculative_turn ?? null,
  };
  const turnMatches = currentTurn.turn_eagerness === turnSettings.turn_eagerness && currentTurn.speculative_turn === turnSettings.speculative_turn;
  const base = {
    agentId,
    promptLength: prompt.length,
    attachedTools: originalToolIds.length,
    toolIds: originalToolIds,
    turnSettings: { ...turnSettings },
  };
  if (originalPrompt === prompt && turnMatches) return { mode: "already-current", ...base };
  if (!apply) return { mode: "dry-run", ...base };

  const restoreOriginal = async () => {
    try {
      await request("PATCH", { conversation_config: {
        agent: { prompt: { prompt: originalPrompt } },
        turn: {
          ...(originalTurn.turn_eagerness !== undefined ? { turn_eagerness: originalTurn.turn_eagerness } : {}),
          ...(originalTurn.speculative_turn !== undefined ? { speculative_turn: originalTurn.speculative_turn } : {}),
        },
      } });
      const readback = (await request())?.conversation_config;
      return readback?.agent?.prompt?.prompt === originalPrompt &&
        JSON.stringify(attachedToolIds(readback?.agent?.prompt)) === JSON.stringify(originalToolIds) &&
        readback?.turn?.turn_eagerness === originalTurn.turn_eagerness &&
        readback?.turn?.speculative_turn === originalTurn.speculative_turn;
    } catch { return false; }
  };
  await request("PATCH", { conversation_config: {
    agent: { prompt: { prompt } },
    turn: {
      turn_eagerness: turnSettings.turn_eagerness,
      speculative_turn: turnSettings.speculative_turn,
    },
  } });
  let after;
  try {
    after = await request();
  } catch {
    // A successful PATCH followed by a failed read is an uncertain outcome.
    // Restore the known prompt and turn settings, then verify the restoration.
    const restored = await restoreOriginal();
    throw new Error(restored ? "Gaffer prompt readback failed; original settings restored and verified."
      : "Gaffer prompt readback failed; rollback could not be verified. Inspect the agent before retrying.");
  }
  const afterConfig = after?.conversation_config ?? {};
  const afterPrompt = afterConfig?.agent?.prompt?.prompt ?? "";
  const afterToolIds = attachedToolIds(afterConfig?.agent?.prompt);
  const afterTurn = afterConfig?.turn ?? {};
  const afterTurnMatches = afterTurn.turn_eagerness === turnSettings.turn_eagerness && afterTurn.speculative_turn === turnSettings.speculative_turn;
  if (afterPrompt !== prompt || JSON.stringify(afterToolIds) !== JSON.stringify(originalToolIds) || !afterTurnMatches) {
    const restored = await restoreOriginal();
    throw new Error(restored ? "Gaffer prompt/turn verification failed; original settings restored and verified."
      : "Gaffer prompt/turn verification failed; rollback could not be verified. Inspect the agent before retrying.");
  }
  return { mode: "applied-and-verified", ...base };
}

async function syncGafferVoiceAgentPrompts({ agentIds, ...options }) {
  if (!Array.isArray(agentIds) || !agentIds.length || agentIds.some(id => typeof id !== "string" || !id.trim()))
    throw new Error("At least one Gaffer voice agent ID is required.");
  const agents = [];
  for (const agentId of new Set(agentIds.map(id => id.trim()))) {
    try {
      agents.push(await syncGafferVoiceAgentPrompt({ ...options, agentId }));
    } catch (error) {
      const failure = new Error(`Gaffer voice prompt failed for ${agentId}: ${error instanceof Error ? error.message : "unknown provider error"}`);
      failure.failedAgentId = agentId;
      failure.completedAgentIds = agents.map(agent => agent.agentId);
      throw failure;
    }
  }
  return { agents };
}

module.exports = { attachedToolIds, syncGafferVoiceAgentPrompt, syncGafferVoiceAgentPrompts };
