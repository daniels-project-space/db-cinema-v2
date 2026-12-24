import { ConvexHttpClient } from "convex/browser";
import { NextRequest, NextResponse } from "next/server";
import { api } from "@cvx/_generated/api";
import { marketingPromoCreateSchema } from "@cvx/lib/marketingPromos";
import { z } from "zod";
import { readMarketingPromoBody } from "../../../../../shared/marketingPromoHttp";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const responseHeaders = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};
const projectIdSchema = z.string().trim().min(1).max(200);
const activeSchema = z.object({
  projectId: projectIdSchema,
  code: z.string().trim().min(3).max(40),
  active: z.boolean(),
}).strict();

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: responseHeaders });
}

function deniedOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin !== new URL(request.url).origin;
  } catch {
    return true;
  }
}

function bearerToken(request: NextRequest) {
  const authorization = request.headers.get("authorization") ?? "";
  const match = /^Bearer ([A-Za-z0-9_-]{32,160})$/.exec(authorization);
  return match?.[1] ?? null;
}

function convexClient() {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  if (!url) throw new Error("Convex is not configured");
  return new ConvexHttpClient(url);
}

function failure(error: unknown) {
  const value = error && typeof error === "object" && "data" in error
    ? String((error as { data?: unknown }).data ?? "")
    : error instanceof Error ? error.message : "";
  const message = value.toLowerCase();
  if (message.includes("unauthorized")) return json({ error: "unauthorized" }, 401);
  if (message.includes("reserved code")) return json({ error: "That code is reserved." }, 400);
  if (message.includes("expiry must")) return json({ error: "Invalid offer expiry." }, 400);
  return json({ error: "Promotion service is unavailable." }, 503);
}

async function readJson(request: NextRequest) {
  const bytes = await readMarketingPromoBody(request);
  if (bytes === null) throw new Error("request_too_large");
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
}

export async function GET(request: NextRequest) {
  if (deniedOrigin(request)) return json({ error: "forbidden" }, 403);
  const token = bearerToken(request);
  if (!token) return json({ error: "unauthorized" }, 401);
  const projectId = projectIdSchema.safeParse(request.nextUrl.searchParams.get("projectId"));
  if (!projectId.success) return json({ error: "invalid project" }, 400);
  try {
    const offers = await convexClient().query(api.promo.marketingList, {
      token,
      projectId: projectId.data,
    });
    return json(offers);
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest) {
  if (deniedOrigin(request)) return json({ error: "forbidden" }, 403);
  const token = bearerToken(request);
  if (!token) return json({ error: "unauthorized" }, 401);
  let body: unknown;
  try {
    body = await readJson(request);
  } catch (error) {
    return json({ error: error instanceof Error && error.message === "request_too_large" ? "request too large" : "invalid JSON" },
      error instanceof Error && error.message === "request_too_large" ? 413 : 400);
  }
  const parsed = marketingPromoCreateSchema.safeParse(body);
  if (!parsed.success) return json({ error: "invalid campaign offer" }, 400);
  try {
    const result = await convexClient().mutation(api.promo.marketingCreate, {
      token,
      ...parsed.data,
    });
    if (!result.created) return json({ error: "That code or campaign link already exists." }, 409);
    return json(result, 201);
  } catch (error) {
    return failure(error);
  }
}

export async function PATCH(request: NextRequest) {
  if (deniedOrigin(request)) return json({ error: "forbidden" }, 403);
  const token = bearerToken(request);
  if (!token) return json({ error: "unauthorized" }, 401);
  let body: unknown;
  try {
    body = await readJson(request);
  } catch (error) {
    return json({ error: error instanceof Error && error.message === "request_too_large" ? "request too large" : "invalid JSON" },
      error instanceof Error && error.message === "request_too_large" ? 413 : 400);
  }
  const parsed = activeSchema.safeParse(body);
  if (!parsed.success) return json({ error: "invalid offer status" }, 400);
  try {
    const result = await convexClient().mutation(api.promo.marketingSetActive, {
      token,
      ...parsed.data,
    });
    if (!result.updated)
      return json({ error: result.reason === "expired" ? "This offer has expired." : "Campaign offer not found." },
        result.reason === "expired" ? 409 : 404);
    return json(result);
  } catch (error) {
    return failure(error);
  }
}
