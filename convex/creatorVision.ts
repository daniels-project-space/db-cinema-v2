/**
 * DCW-45 Creators Program — student ID verification via OpenRouter vision.
 * Any missing key, network failure or unparseable reply falls back to
 * needs_admin_review so a human always makes the final call.
 */
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { BOT_MODEL_DEFAULT } from "./lib/botModel";
import { decideStudentVerdict } from "../shared/creatorProgram";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

export type StudentIdAiReply = {
  isStudentId?: boolean | null;
  institution?: string | null;
  studentName?: string | null;
  expiryDate?: string | null;
  confidence?: number | null;
};

/** Parse the model's JSON reply, tolerating code fences and prose. */
export function parseStudentIdReply(raw: string | null | undefined): StudentIdAiReply | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === "object" ? (parsed as StudentIdAiReply) : null;
  } catch {
    return null;
  }
}

export const checkStudentId = internalAction({
  args: { applicationId: v.id("creator_applications") },
  handler: async (ctx, { applicationId }) => {
    const app: any = await ctx.runQuery(internal.creatorChecks.studentApplication, { applicationId });
    if (!app || !app.studentIdUrl) return null;
    const now = Date.now();
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) {
      await ctx.runMutation(internal.creators.recordStudentVerdict, {
        applicationId,
        verdict: decideStudentVerdict({ accountName: app.accountName, now }),
      });
      return { status: "needs_admin_review" as const };
    }
    let reply: StudentIdAiReply | null = null;
    try {
      const response = await fetch(OPENROUTER_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: process.env.BOT_MODEL || BOT_MODEL_DEFAULT,
          messages: [
            {
              role: "system",
              content:
                "You verify student ID cards for a film-gear rental Creators Program. Reply with JSON only: " +
                '{"isStudentId":boolean,"institution":string|null,"studentName":string|null,' +
                '"expiryDate":"YYYY-MM-DD"|null,"confidence":number}. confidence is 0..1. ' +
                "Never guess: if the image is unclear, set confidence low.",
            },
            {
              role: "user",
              content: [
                { type: "text", text: "Is this a valid, in-date student ID? Return the JSON described." },
                { type: "image_url", image_url: { url: app.studentIdUrl } },
              ],
            },
          ],
          temperature: 0,
        }),
      });
      if (response.ok) {
        const data: any = await response.json();
        reply = parseStudentIdReply(data?.choices?.[0]?.message?.content);
      }
    } catch {
      reply = null;
    }
    const verdict = decideStudentVerdict({
      isStudentId: reply?.isStudentId ?? null,
      studentName: reply?.studentName ?? null,
      institution: reply?.institution ?? null,
      expiryDate: reply?.expiryDate ?? null,
      confidence: reply?.confidence ?? null,
      accountName: app.accountName,
      now,
    });
    await ctx.runMutation(internal.creators.recordStudentVerdict, { applicationId, verdict });
    return { status: verdict.status };
  },
});
