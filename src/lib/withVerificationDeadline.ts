import { withActionDeadline } from "./withActionDeadline";

/** Bound the client wait for a verification request without cancelling the server action. */
export function withVerificationDeadline<T>(read: Promise<T>): Promise<T> {
  return withActionDeadline(read, "Verification request timed out");
}
