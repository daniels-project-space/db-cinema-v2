import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

export async function uploadedReviewAvatar(ctx: Pick<QueryCtx, "storage">, account: Doc<"accounts"> | null) {
  const uploadedId = account?.avatarOwnedStorageId;
  if (!uploadedId || uploadedId !== account?.avatarStorageId) return null;
  try {
    return await ctx.storage.getUrl(uploadedId);
  } catch {
    return null;
  }
}

export function consentedReviewAvatar(
  ctx: Pick<QueryCtx, "storage">,
  account: Doc<"accounts"> | null,
  review: Pick<Doc<"reviews">, "authorImagePublic" | "authorImageStorageId">,
) {
  if (!review.authorImagePublic || !review.authorImageStorageId || review.authorImageStorageId !== account?.avatarOwnedStorageId) return null;
  return uploadedReviewAvatar(ctx, account);
}
