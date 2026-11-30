export type GmailDispatchClaim =
  | { status: "claimed"; id: string; generation: number; messageId: string }
  | { status: "accepted"; providerMessageId?: string; providerThreadId?: string; messageId?: string }
  | { status: "busy" | "uncertain" | "failed_before_dispatch" };

type Identity = { id: string; generation: number; owner: string };
type Receipt = { providerMessageId: string; providerThreadId?: string };

export type GmailDispatchResult =
  | ({ status: "accepted"; messageId?: string } & Receipt)
  | { status: "busy" | "uncertain" | "failed_before_dispatch" };

export async function dispatchGmailOnce<Payload>(args: {
  keyDigest: string;
  payloadDigest: string;
  owner: string;
  claim: (identity: { keyDigest: string; payloadDigest: string; owner: string }) => Promise<GmailDispatchClaim>;
  prepare: (messageId: string) => Promise<Payload>;
  beginDispatch: (identity: Identity) => Promise<boolean>;
  failBeforeDispatch: (identity: Identity) => Promise<boolean>;
  send: (payload: Payload) => Promise<Receipt>;
  finish: (args: Identity & { outcome: "accepted" | "uncertain"; providerMessageId?: string; providerThreadId?: string }) => Promise<boolean>;
}): Promise<GmailDispatchResult> {
  const claim = await args.claim({ keyDigest: args.keyDigest, payloadDigest: args.payloadDigest, owner: args.owner });
  if (claim.status === "accepted") {
    return claim.providerMessageId
      ? { status: "accepted", providerMessageId: claim.providerMessageId, providerThreadId: claim.providerThreadId, messageId: claim.messageId }
      : { status: "uncertain" };
  }
  if (claim.status !== "claimed") return { status: claim.status };
  const identity = { id: claim.id, generation: claim.generation, owner: args.owner };
  let payload: Payload;
  try {
    payload = await args.prepare(claim.messageId);
  } catch {
    try {
      return await args.failBeforeDispatch(identity) ? { status: "failed_before_dispatch" } : { status: "uncertain" };
    } catch {
      return { status: "uncertain" };
    }
  }
  try {
    if (!await args.beginDispatch(identity)) return { status: "uncertain" };
  } catch {
    return { status: "uncertain" };
  }
  let receipt: Receipt;
  try {
    receipt = await args.send(payload);
    if (!receipt?.providerMessageId?.trim()) throw new Error("Missing provider receipt");
  } catch {
    try { await args.finish({ ...identity, outcome: "uncertain" }); } catch {}
    return { status: "uncertain" };
  }
  try {
    if (!await args.finish({ ...identity, outcome: "accepted", ...receipt })) return { status: "uncertain" };
  } catch {
    return { status: "uncertain" };
  }
  return { status: "accepted", ...receipt, messageId: claim.messageId };
}
