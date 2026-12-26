"use node";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { namesMatch, normalizeInstagramHandle, validInstagramHandle } from "../shared/filmFundChallenge";

const MODEL = "google/gemini-3.7-flash";

async function visionJson(imageUrl: string, prompt: string): Promise<any | null> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key || !imageUrl) return null;
  try {
    const res = await fetch(imageUrl);
    if (!res.ok) return null;
    const type = res.headers.get("content-type") || "image/jpeg";
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 8 * 1024 * 1024) return null;
    const dataUrl = `data:${type.split(";")[0]};base64,${buf.toString("base64")}`;
    const out = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0,
        messages: [{ role: "user", content: [{ type: "text", text: prompt }, { type: "image_url", image_url: { url: dataUrl } }] }],
      }),
      signal: AbortSignal.timeout(25000),
    });
    if (!out.ok) return null;
    const json: any = await out.json();
    const text = String(json?.choices?.[0]?.message?.content ?? "");
    const match = text.match(/\{[\s\S]*\}/);
    return match ? JSON.parse(match[0]) : null;
  } catch {
    return null;
  }
}

export const checkStudentId = action({
  args: { token: v.string(), applicationId: v.id("film_fund_applications") },
  handler: async (ctx, a): Promise<any> => {
    const c: any = await ctx.runQuery(internal.filmFundChallenge.checkContext, a);
    if (!c.app.studentIdImageId || !c.studentIdUrl) throw Error("Upload your Student ID first.");
    const parsed = await visionJson(c.studentIdUrl, "You are checking a student ID card image. Reply with JSON only: {\"isStudentId\": boolean, \"nameOnId\": string, \"institution\": string, \"expiryDate\": string, \"expired\": boolean}. expired is true only if the expiry date is clearly before today.");
    const accountName = String(c.accountName || c.app.fullName || "");
    let verdict: "verified" | "needs_admin_review" | "failed" = "needs_admin_review";
    let nameMatchesAccount = false;
    let details = "Automatic Student ID check could not be completed. An admin will review it.";
    if (parsed) {
      const nameOnId = String(parsed.nameOnId ?? "");
      nameMatchesAccount = namesMatch(nameOnId, accountName) || namesMatch(nameOnId, c.app.fullName);
      const isStudentId = parsed.isStudentId === true;
      const expired = parsed.expired === true;
      if (isStudentId && !expired && nameMatchesAccount) { verdict = "verified"; details = "Student ID looks valid and the name matches the account."; }
      else if (parsed.isStudentId === false) { verdict = "failed"; details = "The uploaded image does not look like a student ID."; }
      else if (expired) { verdict = "failed"; details = "The student ID appears to be expired."; }
      else if (nameOnId && !nameMatchesAccount) { verdict = "failed"; details = "The name on the student ID does not match the account name."; }
      else { verdict = "needs_admin_review"; details = "Student ID needs an admin review."; }
    }
    let diditNameMatchStatus: "matched" | "mismatch" | "pending_didit_verification" | "not_required" = "pending_didit_verification";
    if (c.idVerified && c.diditName) {
      const idName = String(parsed?.nameOnId ?? "");
      diditNameMatchStatus = namesMatch(c.diditName, accountName) && (!idName || namesMatch(c.diditName, idName)) ? "matched" : "mismatch";
    }
    const check = {
      verdict,
      isStudentId: parsed ? parsed.isStudentId === true : undefined,
      nameOnId: parsed?.nameOnId ? String(parsed.nameOnId).slice(0, 160) : undefined,
      nameMatchesAccount,
      expired: parsed ? parsed.expired === true : undefined,
      institution: parsed?.institution ? String(parsed.institution).slice(0, 160) : undefined,
      details,
      checkedAt: Date.now(),
    };
    await ctx.runMutation(internal.filmFundChallenge.saveStudentIdCheck, { applicationId: a.applicationId, check, diditNameMatchStatus });
    return { ...check, diditNameMatchStatus };
  },
});

async function profileStatus(handle: string): Promise<"ok" | "missing" | "unknown"> {
  try {
    const res = await fetch(`https://www.instagram.com/${handle}/`, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(8000), headers: { "User-Agent": "Mozilla/5.0" } });
    if (res.status === 404) return "missing";
    if (res.status >= 200 && res.status < 400) return "ok";
    return "unknown";
  } catch {
    return "unknown";
  }
}

export const checkInstagram = action({
  args: { token: v.string(), applicationId: v.id("film_fund_applications") },
  handler: async (ctx, a): Promise<any> => {
    const c: any = await ctx.runQuery(internal.filmFundChallenge.checkContext, a);
    const handle = normalizeInstagramHandle(c.app.instagramHandle ?? "");
    let verdict: "verified" | "needs_review" | "failed" = "needs_review";
    const notes: string[] = [];
    if (!validInstagramHandle(handle)) {
      verdict = "failed";
      notes.push("Instagram handle format is invalid.");
    } else {
      const profile = await profileStatus(handle);
      if (profile === "missing") { verdict = "failed"; notes.push("Instagram profile was not found."); }
      else if (profile === "ok") notes.push("Instagram profile is reachable.");
      else notes.push("Instagram profile could not be confirmed automatically.");
      const proofUrl = String(c.app.instagramProofUrl ?? "");
      if (proofUrl) {
        if (/^https:\/\/(www\.)?instagram\.com\//i.test(proofUrl)) notes.push("Proof link is an Instagram URL.");
        else { verdict = "failed"; notes.push("Proof link is not an Instagram URL."); }
      }
      if (c.proofUrl && verdict !== "failed") {
        const seen = await visionJson(c.proofUrl, "Does this screenshot show an Instagram repost, share, tag, like or follow involving dbcinemarentals or dbcinemarentalslondon? Reply JSON only: {\"showsChallengeShare\": boolean, \"details\": string}.");
        if (seen?.showsChallengeShare === true) notes.push("Screenshot shows the DB Cinema Instagram challenge share.");
        else if (seen && seen.showsChallengeShare === false) { verdict = "failed"; notes.push("Screenshot does not show the required Instagram repost or tag."); }
        else notes.push("Screenshot needs an admin review.");
      }
      if (verdict !== "failed") {
        const proofOk = (!proofUrl || /^https:\/\/(www\.)?instagram\.com\//i.test(proofUrl)) && (!!proofUrl || !!c.app.instagramProofImageId);
        verdict = profile === "ok" && proofOk && (!c.proofUrl || notes.some((n) => n.includes("Screenshot shows"))) ? "verified" : "needs_review";
        if (profile === "ok" && proofUrl && !c.proofUrl && proofOk) verdict = "verified";
      }
    }
    const check = { verdict, details: notes.join(" ") || "Instagram check needs review.", checkedAt: Date.now() };
    await ctx.runMutation(internal.filmFundChallenge.saveInstagramCheck, { applicationId: a.applicationId, check });
    return check;
  },
});
