"use node";

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { DIDIT_WEBHOOK_MAX_BYTES } from "./diditWebhookBody";
import { DIDIT_INBOX_CHUNK_LENGTH, DIDIT_INBOX_MAX_ENVELOPE_LENGTH, validDiditInboxChunks } from "./diditInboxLimits";

type Binding = { eventId:string; sessionId:string; vendorData:string; eventAt:number; payloadDigest:string };

function keyFrom(value:string):Buffer {
  const key=Buffer.from(value,"base64");
  if(key.length!==32||key.toString("base64")!==value) throw Error("Didit inbox key unavailable");
  return key;
}

function aad(binding:Binding):Buffer {
  if(!binding.eventId||binding.eventId.length>256||!binding.sessionId||binding.sessionId.length>256||!binding.vendorData||binding.vendorData.length>512||!Number.isSafeInteger(binding.eventAt)||binding.eventAt<=0||! /^[a-f0-9]{64}$/.test(binding.payloadDigest)) throw Error("Invalid Didit inbox binding");
  return Buffer.from(JSON.stringify(["didit-inbox-v1",binding.eventId,binding.sessionId,binding.vendorData,binding.eventAt,binding.payloadDigest]));
}

export function diditPayloadDigest(body:string):string {
  if(Buffer.byteLength(body,"utf8")>DIDIT_WEBHOOK_MAX_BYTES) throw Error("Didit payload too large for inbox");
  return createHash("sha256").update(body,"utf8").digest("hex");
}

export function sealDiditInboxPayload(body:string,binding:Binding,keyValue:string):string {
  if(diditPayloadDigest(body)!==binding.payloadDigest) throw Error("Didit payload digest mismatch");
  const nonce=randomBytes(12),cipher=createCipheriv("aes-256-gcm",keyFrom(keyValue),nonce);
  cipher.setAAD(aad(binding));
  const ciphertext=Buffer.concat([cipher.update(body,"utf8"),cipher.final()]);
  return JSON.stringify({version:1,nonce:nonce.toString("base64"),tag:cipher.getAuthTag().toString("base64"),ciphertext:ciphertext.toString("base64")});
}

export function openDiditInboxPayload(value:string,binding:Binding,keyValue:string):string {
  if(value.length>DIDIT_INBOX_MAX_ENVELOPE_LENGTH) throw Error("Invalid Didit inbox payload");
  const envelope=JSON.parse(value);
  if(!envelope||envelope.version!==1||typeof envelope.nonce!=="string"||typeof envelope.tag!=="string"||typeof envelope.ciphertext!=="string") throw Error("Invalid Didit inbox payload");
  const nonce=Buffer.from(envelope.nonce,"base64"),tag=Buffer.from(envelope.tag,"base64"),ciphertext=Buffer.from(envelope.ciphertext,"base64");
  if(nonce.length!==12||tag.length!==16||nonce.toString("base64")!==envelope.nonce||tag.toString("base64")!==envelope.tag||ciphertext.toString("base64")!==envelope.ciphertext||ciphertext.length>DIDIT_WEBHOOK_MAX_BYTES) throw Error("Invalid Didit inbox payload");
  const cipher=createDecipheriv("aes-256-gcm",keyFrom(keyValue),nonce);
  cipher.setAAD(aad(binding));cipher.setAuthTag(tag);
  const body=Buffer.concat([cipher.update(ciphertext),cipher.final()]).toString("utf8");
  if(diditPayloadDigest(body)!==binding.payloadDigest) throw Error("Didit payload digest mismatch");
  return body;
}

export function chunkDiditInboxPayload(value:string):string[] {
  const chunks:string[]=[];
  for(let offset=0;offset<value.length;offset+=DIDIT_INBOX_CHUNK_LENGTH) chunks.push(value.slice(offset,offset+DIDIT_INBOX_CHUNK_LENGTH));
  if(!validDiditInboxChunks(chunks)) throw Error("Invalid Didit inbox payload");
  return chunks;
}

export function openDiditInboxChunks(chunks:string[],binding:Binding,keyValue:string):string {
  if(!validDiditInboxChunks(chunks)) throw Error("Invalid Didit inbox chunks");
  return openDiditInboxPayload(chunks.join(""),binding,keyValue);
}
