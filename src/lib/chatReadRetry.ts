export function retryVisibleChatRead(
  read: () => Promise<unknown>,
  onSuccess: () => void,
  delays = [1000, 3000, 10000],
): () => void {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retries = 0;
  const attempt = async () => {
    try {
      await read();
      if (!cancelled) onSuccess();
    } catch {
      if (!cancelled && retries < delays.length) {
        timer = setTimeout(attempt, delays[retries++]);
      }
    }
  };
  void attempt();
  return () => {
    cancelled = true;
    if (timer !== undefined) clearTimeout(timer);
  };
}
