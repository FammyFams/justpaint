"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { hashedClientIp } from "@/lib/client-ip";
import { deletePaintingRecord } from "@/lib/delete-painting";
import { ADMIN_COOKIE, adminToken, isAdmin, safeEqual } from "@/lib/admin";
import { ADMIN_FLAG_COOKIE } from "@/lib/session-cookie";
import { revalidateAllFeeds } from "@/lib/revalidate";
import { challengeById, challengeColumns } from "@/lib/challenges";
import { getLatestComments, type AdminComment, type CommentCursor } from "@/lib/admin-comments";
import { z } from "zod";
import { SERVER_BUSY } from "@/lib/busy";
import { isUuid } from "@/lib/artist-url";
import { deleteAccount } from "@/lib/writes/account";

export async function adminLoginAction(
  _prev: { error: string } | null,
  formData: FormData
): Promise<{ error: string } | null> {
  const password = process.env.ADMIN_PASSWORD;
  const token = adminToken();
  if (!password || !token) {
    return { error: "ADMIN_PASSWORD isn't set on the server." };
  }

  // At most 5 attempts per IP per 15 minutes, so the password can't be
  // guessed by brute force. Every attempt counts, right or wrong.
  const { error: limitError } = await createAdminClient().rpc("claim_admin_login_attempt", {
    p_ip_hash: await hashedClientIp(),
  });
  if (limitError) {
    if (limitError.message.includes("rate_limited_admin")) {
      return { error: "Too many tries. Wait 15 minutes and try again." };
    }
    console.error("claim_admin_login_attempt failed", limitError);
    return { error: "Couldn't check that right now. Try again." };
  }

  const attempt = String(formData.get("password") ?? "");
  if (!safeEqual(attempt, password)) {
    return { error: "Wrong password." };
  }

  const cookieOptions = {
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  } as const;
  const cookieStore = await cookies();
  cookieStore.set(ADMIN_COOKIE, token, { ...cookieOptions, httpOnly: true });
  // Readable by scripts and proves nothing: it only tells the browser to ask
  // the server whether this is an admin (components/viewer.tsx).
  cookieStore.set(ADMIN_FLAG_COOKIE, "1", cookieOptions);
  redirect("/admin");
}

export async function adminLogoutAction() {
  const cookieStore = await cookies();
  cookieStore.delete(ADMIN_COOKIE);
  cookieStore.delete(ADMIN_FLAG_COOKIE);
  redirect("/admin");
}

export async function adminReviewAccountAction(target: { id: string } | { name: string }) {
  if (!(await isAdmin())) return { error: "Not authorized." };
  const admin = createAdminClient();
  const query = admin.from("profiles").select("id, display_name");
  if (target && "id" in target && typeof target.id === "string" && isUuid(target.id)) {
    query.eq("id", target.id);
  } else if (target && "name" in target && typeof target.name === "string" &&
    /^[a-z0-9._ -]{1,100}$/i.test(target.name.trim())) {
    query.ilike("display_name", target.name.trim().replaceAll("_", "\\_"));
  } else {
    return { error: "Enter a display name." };
  }
  const { data, error } = await query.maybeSingle();
  if (error) return { error: SERVER_BUSY };
  if (!data) return { error: "No account found with that name or ID." };
  const [posts, comments] = await Promise.all([
    admin.from("paintings").select("id", { count: "exact", head: true }).eq("owner_id", data.id),
    admin.from("comments").select("id", { count: "exact", head: true }).eq("user_id", data.id),
  ]);
  if (posts.count === null || comments.count === null) return { error: SERVER_BUSY };
  return { account: { id: data.id, name: data.display_name, posts: posts.count, comments: comments.count } };
}

export async function adminDeleteAccountAction(id: string, confirmedName: string) {
  if (!(await isAdmin())) return { error: "Not authorized." };
  if (typeof id !== "string" || !isUuid(id) || typeof confirmedName !== "string" || !confirmedName) {
    return { error: "Invalid account." };
  }
  const { data, error } = await createAdminClient()
    .from("profiles").select("display_name").eq("id", id).maybeSingle();
  if (error) return { error: SERVER_BUSY };
  if (!data || data.display_name !== confirmedName) {
    return { error: "The account name no longer matches. Review the account again." };
  }
  return deleteAccount(id);
}

export async function adminDeleteCommentsAction(
  authorId: string,
  ids: string[]
): Promise<{ error: string } | { success: true }> {
  if (!(await isAdmin())) return { error: "Not authorized." };
  if (
    typeof authorId !== "string" || !isUuid(authorId) ||
    !Array.isArray(ids) || !ids.length || ids.length > 50 ||
    ids.some((id) => typeof id !== "string" || !isUuid(id))
  ) return { error: "Invalid comment selection." };

  const { data, error } = await createAdminClient()
    .from("comments")
    .delete()
    .eq("user_id", authorId)
    .in("id", ids)
    .select("painting_id");
  if (error) {
    console.error("adminDeleteCommentsAction failed", error);
    return { error: SERVER_BUSY };
  }
  for (const id of new Set(data.map((row) => row.painting_id))) {
    revalidatePath(`/painting/${id}`);
  }
  return { success: true };
}

export async function adminDeletePaintingAction(
  paintingId: string
): Promise<{ error: string } | { success: true }> {
  if (!(await isAdmin())) return { error: "Not authorized." };

  const result = await deletePaintingRecord(paintingId, null);
  if ("error" in result) return result;

  revalidatePath("/admin");
  return { success: true };
}

/**
 * Puts a post in a challenge (an id from lib/challenges.ts) or takes it out
 * (null), and sets which day's prompt it's for (null = no day). Taking a
 * post out also clears the day.
 */
export async function adminSetChallengeAction(
  paintingId: string,
  challengeId: string | null,
  day: number | null = null
): Promise<{ error: string } | { success: true }> {
  if (!(await isAdmin())) return { error: "Not authorized." };
  const challenge = challengeById(challengeId);
  if (challengeId !== null && !challenge) return { error: "That challenge doesn't exist." };
  const days = challenge?.prompts.length ?? 31;
  if (day !== null && !(Number.isInteger(day) && day >= 1 && day <= days)) {
    return { error: `Pick a day from 1 to ${days}.` };
  }

  const { error } = await createAdminClient()
    .from("paintings")
    .update(challengeColumns(challenge?.id ?? null, day))
    .eq("id", paintingId);
  if (error) {
    console.error("adminSetChallengeAction failed", paintingId, error);
    return { error: "Couldn't save that. Try again." };
  }

  revalidatePath("/admin");
  // Whichever challenge it was in before needs rebuilding too.
  revalidateAllFeeds();
  revalidatePath(`/painting/${paintingId}`);
  // Its share picture shows the challenge day.
  revalidatePath(`/painting/${paintingId}/opengraph-image`);
  return { success: true };
}

const cursorSchema = z.object({ createdAt: z.iso.datetime({ offset: true }), id: z.uuid() });

export async function adminLatestCommentsAction(authorId?: string, before?: CommentCursor): Promise<
  { error: string } | { comments: AdminComment[]; hasMore: boolean }
> {
  if (!(await isAdmin())) return { error: "Not authorized." };
  try {
    if (authorId !== undefined && (typeof authorId !== "string" || !isUuid(authorId))) {
      return { error: "Invalid commenter." };
    }
    if (before !== undefined && (!authorId || !cursorSchema.safeParse(before).success)) {
      return { error: "Invalid comment position." };
    }
    const rows = await getLatestComments(authorId ? 51 : 50, authorId, before);
    return { comments: rows.slice(0, 50), hasMore: rows.length > 50 };
  } catch (error) {
    console.error("adminLatestCommentsAction failed", error);
    return { error: SERVER_BUSY };
  }
}
