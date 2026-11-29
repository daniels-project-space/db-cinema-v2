import { DIDIT_WEBHOOK_MAX_BYTES } from "./diditWebhookBody";

export const DIDIT_INBOX_CHUNK_LENGTH = 200_000;
export const DIDIT_INBOX_MAX_ENVELOPE_LENGTH = Math.ceil(DIDIT_WEBHOOK_MAX_BYTES * 4 / 3) + 512;
export const DIDIT_INBOX_MAX_CHUNKS = Math.ceil(DIDIT_INBOX_MAX_ENVELOPE_LENGTH / DIDIT_INBOX_CHUNK_LENGTH);
export const DIDIT_INBOX_MAX_OUTSTANDING_PER_SESSION = 32;
export const DIDIT_INBOX_MAX_OUTSTANDING_GLOBAL = 128;

export function validDiditInboxChunks(chunks:string[]):boolean {
  if(!chunks.length||chunks.length>DIDIT_INBOX_MAX_CHUNKS) return false;
  let length=0;
  for(const [index,chunk] of chunks.entries()) {
    if(!chunk.length||chunk.length>DIDIT_INBOX_CHUNK_LENGTH||index<chunks.length-1&&chunk.length!==DIDIT_INBOX_CHUNK_LENGTH||!/^[\x20-\x7e]+$/.test(chunk)) return false;
    length+=chunk.length;
  }
  return length<=DIDIT_INBOX_MAX_ENVELOPE_LENGTH;
}
