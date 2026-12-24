import { GAFFER_RENTAL_PLANNER_BODY_LIMIT } from "../../../../../shared/siteRequestBodyLimits";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { handleChat } from "@/lib/gaffer";

export const runtime = "nodejs";

const line = z.object({
  listingId: z.string().min(1).max(128),
  title: z.string().min(1).max(500),
  qty: z.number().int().min(1).max(100),
  start: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  pickupTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  returnTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
}).strict().refine(value => value.end >= value.start);

const input = z.object({
  bookingId: z.string().min(1).max(128),
  status: z.string().min(1).max(50),
  generation: z.number().int().nonnegative(),
  lines: z.array(line).min(1).max(100),
  messages: z.array(z.object({ sender: z.enum(["renter", "bot", "owner", "system"]), text: z.string().max(4000) }).strict()).min(1).max(100),
}).strict();

export async function POST(request: Request) {
  const secret = process.env.GAFFER_RENTAL_PLANNER_SECRET ?? "";
  const authorization = request.headers.get("authorization") ?? "";
  const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  const expectedBytes = Buffer.from(secret);
  const suppliedBytes = Buffer.from(supplied);
  if (expectedBytes.length < 32 || expectedBytes.length !== suppliedBytes.length || !timingSafeEqual(expectedBytes, suppliedBytes)) {
    return new Response(null, { status: 401 });
  }
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isSafeInteger(contentLength) || contentLength < 0 || contentLength > GAFFER_RENTAL_PLANNER_BODY_LIMIT) return new Response(null, { status: 413 });
  if (!request.body) return new Response(null, { status: 400 });
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > GAFFER_RENTAL_PLANNER_BODY_LIMIT) {
        await reader.cancel();
        return new Response(null, { status: 413 });
      }
      chunks.push(value);
    }
  } catch { return new Response(null, { status: 400 }); }
  const raw = Buffer.concat(chunks).toString("utf8");
  let payload: unknown;
  try { payload = JSON.parse(raw); } catch { return new Response(null, { status: 400 }); }
  const parsed = input.safeParse(payload);
  if (!parsed.success) return new Response(null, { status: 400 });
  const data = parsed.data;
  try {
    const result = await handleChat({
      channel: "rental-planner",
      messages: data.messages.map(message => ({ role: message.sender === "renter" ? "user" : "assistant", content: message.text })),
    }, { booking: { _id: data.bookingId, status: data.status, lineItems: data.lines } });
    return Response.json({
      enquiry: result.enquiry ?? null,
      cards: result.cards,
      generation: data.generation,
      ...(result.quoteClarification ? { quoteClarification: result.quoteClarification } : {}),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "Planner unavailable" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
