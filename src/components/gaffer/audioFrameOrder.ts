/** Tracks provider audio frames without treating repeated silence as a replay. */
export function createAudioFrameOrder() {
  let latestEventId = -1;
  const alignedChunks = new Set<string>();

  return {
    accept(frame: { event_id?: unknown; audio_base_64?: unknown; alignment?: unknown }) {
      const id = frame.event_id;
      if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 0) return true;
      if (id < latestEventId) return false;
      if (id > latestEventId) {
        latestEventId = id;
        alignedChunks.clear();
      }
      // An event ID may cover several chunks. Without alignment, identical
      // PCM can be a legitimate repeated sound or silence at a new position.
      // Only deduplicate when the provider supplies a position for the chunk.
      const alignment = frame.alignment;
      if (!alignment || typeof alignment !== "object" || typeof frame.audio_base_64 !== "string") return true;
      const timing = alignment as { char_start_times_ms?: unknown };
      if (!Array.isArray(timing.char_start_times_ms) || !timing.char_start_times_ms.length ||
          !timing.char_start_times_ms.every(t => typeof t === "number" && Number.isFinite(t))) return true;
      const key = `${frame.audio_base_64}:${JSON.stringify(alignment)}`;
      if (alignedChunks.has(key)) return false;
      alignedChunks.add(key);
      if (alignedChunks.size > 64) alignedChunks.delete(alignedChunks.values().next().value!);
      return true;
    },
  };
}
