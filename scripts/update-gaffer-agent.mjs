import gafferPrompt from "./lib/gafferVoicePrompt.cjs";
import gafferAgentUpdater from "./lib/gafferVoiceAgentPrompt.cjs";
import voiceSettings from "./lib/gafferVoiceTurnSettings.cjs";

// Include the agents actually used by the sales and support call surfaces.
// The explicit legacy override remains supported for a targeted update.
const agentIds = process.env.GAFFER_VOICE_AGENT_ID?.trim()
  ? [process.env.GAFFER_VOICE_AGENT_ID.trim()]
  : voiceSettings.configuredGafferVoiceAgentIds();
const apiKey = process.env.ELEVENLABS_API_KEY ?? "";
const apply = process.argv.includes("--apply");
const result = await gafferAgentUpdater.syncGafferVoiceAgentPrompts({
  agentIds,
  apiKey,
  prompt: gafferPrompt.GAFFER_VOICE_PROMPT,
  apply,
});
for (const agent of result.agents) {
  console.log(`${agent.agentId}: ${agent.mode}; prompt ${agent.promptLength} characters; turn eagerness ${agent.turnSettings.turn_eagerness}, speculative turns ${agent.turnSettings.speculative_turn ? "enabled" : "disabled"}; ${agent.attachedTools} tools attached, IDs preserved.`);
}
