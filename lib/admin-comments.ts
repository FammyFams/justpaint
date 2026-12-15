import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

export interface AdminComment {
  id: string;
  body: string;
  createdAt: string;
  authorId: string;
  authorName: string;
  paintingId: string;
  paintingTitle: string;
}

export type CommentCursor = Pick<AdminComment, "createdAt" | "id">;

/** The ID breaks ties when comments have the same timestamp. */
export async function getLatestComments(
  limit = 50, authorId?: string, before?: CommentCursor
): Promise<AdminComment[]> {
  const query = createAdminClient()
    .from("comments")
    .select("id, body, created_at, user_id, painting_id, profiles ( display_name ), paintings ( title )")
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);
  if (authorId) query.eq("user_id", authorId);
  if (before) {
    query.or(`created_at.lt.${before.createdAt},and(created_at.eq.${before.createdAt},id.lt.${before.id})`);
  }
  const { data, error } = await query;
  if (error) throw new Error(`getLatestComments failed: ${error.message}`);
  return (data ?? []).map((row) => ({
    id: row.id,
    body: row.body,
    createdAt: row.created_at,
    authorId: row.user_id,
    authorName: row.profiles?.display_name || "Someone",
    paintingId: row.painting_id,
    paintingTitle: row.paintings?.title ?? "a deleted post",
  }));
}
