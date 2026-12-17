/** Bound the client wait without cancelling the server action. */
export function withActionDeadline<T>(request: Promise<T>, timeoutMessage: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(timeoutMessage)), 45_000);
  });
  return Promise.race([request, deadline]).finally(() => clearTimeout(timer));
}
