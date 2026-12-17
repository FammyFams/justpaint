import type { SupabaseClient } from "@supabase/supabase-js";
import { createPublicClient } from "@/lib/supabase/public";
import type { Database } from "@/lib/supabase/database.types";
import type { Artist, Comment, Painting, Tag } from "@/lib/types";
import { artistSlug, isUuid } from "@/lib/artist-url";
import { avatarUrlOrNull } from "@/lib/avatar-url";
import { challengeById, lastShownDay } from "@/lib/challenges";

// Everything here reads what any visitor can see, with a client that never
// reads cookies, so the pages using it can be cached (lib/supabase/public.ts).

const PAINTING_SELECT = `
  id, title, description, image_path, aspect, owner_id, guest_name, created_at, heart_count,
  challenge, challenge_day,
  profiles!paintings_owner_id_fkey ( display_name, avatar_url ),
  paintings_tags ( tags ( id, name, slug ) )
`;

interface PaintingRow {
  id: string;
  title: string;
  description: string;
  image_path: string;
  aspect: "portrait" | "landscape" | "square";
  owner_id: string | null;
  guest_name: string | null;
  created_at: string;
  heart_count: number;
  challenge: string | null;
  challenge_day: number | null;
  profiles: { display_name: string; avatar_url: string | null } | null;
  paintings_tags: { tags: { id: string; name: string; slug: string } | null }[];
}

function toPainting(
  supabase: SupabaseClient<Database>,
  row: PaintingRow
): Painting {
  const imageUrl = supabase.storage
    .from("paintings")
    .getPublicUrl(row.image_path).data.publicUrl;

  return {
    id: row.id,
    title: row.title,
    description: row.description,
    imagePath: row.image_path,
    imageUrl,
    aspect: row.aspect,
    artistId: row.owner_id,
    authorName: row.owner_id
      ? row.profiles?.display_name || "Unknown artist"
      : row.guest_name || "Guest",
    authorAvatarUrl: row.owner_id ? avatarUrlOrNull(row.profiles?.avatar_url) : null,
    tags: row.paintings_tags
      .map((pt) => pt.tags)
      .filter((t): t is Tag => Boolean(t)),
    // Hearts only; the old account "likes" table is retired (writes revoked
    // in migration 20260926000002).
    likeCount: row.heart_count,
    createdAt: row.created_at,
    challenge: row.challenge,
    challengeDay: row.challenge_day,
  };
}

// A failed query means Supabase is down or over a limit. Throwing shows
// app/error.tsx ("The server is busy") instead of an empty wall or a 404.
function throwBusy(where: string, error: { message: string }): never {
  throw new Error(`${where} failed: ${error.message}`);
}

// A malformed id in the URL (not a uuid) is a missing page, not an outage.
function isBadId(error: { code?: string }) {
  return error.code === "22P02";
}

export interface FeedPage {
  paintings: Painting[];
  /** More posts exist past this page. */
  hasMore: boolean;
  /** Every matching post, not just this page. Only set when asked for. */
  total?: number;
}

export async function getFeed({
  tag: tagSlug,
  challenge,
  limit,
  withCount = false,
}: {
  tag?: string;
  /** Only this challenge's entries (an id from lib/challenges.ts). */
  challenge?: string;
  limit: number;
  withCount?: boolean;
}): Promise<FeedPage> {
  const supabase = createPublicClient();

  // A tag filters on a second copy of the tags embed (tag_filter), so the
  // paintings_tags list each card shows stays complete. This used to fetch
  // every matching id and send them back in the URL: with 1,400 watercolor
  // posts that URL was too long and /?tag=watercolor failed with a 500.
  const select = tagSlug
    ? `${PAINTING_SELECT}, tag_filter:paintings_tags!inner ( tags!inner ( slug ) )`
    : PAINTING_SELECT;

  // One extra row tells us whether there are more posts past this page.
  let query = supabase
    .from("paintings")
    .select(select, withCount ? { count: "exact" } : undefined);

  if (tagSlug) {
    query = query.eq("tag_filter.tags.slug", tagSlug);
  }
  if (challenge) {
    // Grouped by prompt day, newest day first; posts with no day go last.
    // Entries for a day that hasn't come yet wait for it.
    const c = challengeById(challenge);
    query = query.eq("challenge", challenge);
    if (c) query = query.or(`challenge_day.is.null,challenge_day.lte.${lastShownDay(c)}`);
    query = query.order("challenge_day", { ascending: false, nullsFirst: false });
  }
  query = query.order("created_at", { ascending: false }).limit(limit + 1);

  const { data, error, count } = await query;
  if (error) throwBusy("getFeed", error);
  const rows = (data ?? []) as unknown as PaintingRow[];

  return {
    paintings: rows.slice(0, limit).map((row) => toPainting(supabase, row)),
    hasMore: rows.length > limit,
    total: withCount ? (count ?? 0) : undefined,
  };
}

export async function getPaintingById(
  id: string,
  client?: SupabaseClient<Database>
): Promise<Painting | null> {
  const supabase = client ?? createPublicClient();
  const { data, error } = await supabase
    .from("paintings")
    .select(PAINTING_SELECT)
    .eq("id", id)
    .maybeSingle();

  if (error && !isBadId(error)) throwBusy("getPaintingById", error);
  if (error || !data) return null;
  return toPainting(supabase, data as unknown as PaintingRow);
}

export async function getPaintingsByArtist(
  artistId: string,
  client?: SupabaseClient<Database>
): Promise<Painting[]> {
  const supabase = client ?? createPublicClient();
  const { data, error } = await supabase
    .from("paintings")
    .select(PAINTING_SELECT)
    .eq("owner_id", artistId)
    .order("created_at", { ascending: false });

  if (error && !isBadId(error)) throwBusy("getPaintingsByArtist", error);
  if (error || !data) return [];
  return (data as unknown as PaintingRow[]).map((row) => toPainting(supabase, row));
}

interface CommentRow {
  id: string;
  painting_id: string;
  user_id: string;
  body: string;
  created_at: string;
  profiles: { display_name: string; avatar_url: string | null } | null;
}

export async function getCommentsForPainting(paintingId: string): Promise<Comment[]> {
  const supabase = createPublicClient();
  const { data, error } = await supabase
    .from("comments")
    .select("id, painting_id, user_id, body, created_at, profiles ( display_name, avatar_url )")
    .eq("painting_id", paintingId)
    .order("created_at", { ascending: true });

  if (error || !data) return [];
  return (data as unknown as CommentRow[]).map((row) => ({
    id: row.id,
    paintingId: row.painting_id,
    authorId: row.user_id,
    authorName: row.profiles?.display_name || "Someone",
    authorAvatarUrl: avatarUrlOrNull(row.profiles?.avatar_url),
    body: row.body,
    createdAt: row.created_at,
  }));
}

export async function getAllTags(): Promise<Tag[]> {
  const supabase = createPublicClient();
  const { data } = await supabase.from("tags").select("id, name, slug").order("name");
  return data ?? [];
}

export async function getArtistById(
  id: string,
  client?: SupabaseClient<Database>
): Promise<Artist | null> {
  const supabase = client ?? createPublicClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, display_name, bio, avatar_url, created_at")
    .eq("id", id)
    .maybeSingle();

  if (error && !isBadId(error)) throwBusy("getArtistById", error);
  if (error || !data) return null;
  return {
    id: data.id,
    displayName: data.display_name || "Unnamed artist",
    bio: data.bio || "",
    avatarUrl: avatarUrlOrNull(data.avatar_url),
    joinedAt: data.created_at,
  };
}

export interface SitemapPainting {
  id: string;
  createdAt: string;
  /** The account that posted it; null for guest posts. */
  artist: { id: string; displayName: string } | null;
}

/**
 * Every painting's id, post date and account, newest first, for the
 * sitemap. Uses a cookie-free client so the sitemap can be cached instead
 * of built per request.
 */
export async function getSitemapPaintings(): Promise<SitemapPainting[]> {
  const supabase = createPublicClient();
  // Supabase returns at most 1000 rows per request, so read in chunks.
  const CHUNK = 1000;
  const rows: {
    id: string;
    created_at: string;
    owner_id: string | null;
    profiles: { display_name: string } | null;
  }[] = [];
  for (let from = 0; from < 50000; from += CHUNK) {
    const { data, error } = await supabase
      .from("paintings")
      .select("id, created_at, owner_id, profiles!paintings_owner_id_fkey ( display_name )")
      .order("created_at", { ascending: false })
      .range(from, from + CHUNK - 1);
    if (error) throwBusy("getSitemapPaintings", error);
    rows.push(...((data ?? []) as unknown as typeof rows));
    if (!data || data.length < CHUNK) break;
  }
  return rows.map((row) => ({
    id: row.id,
    createdAt: row.created_at,
    artist: row.owner_id
      ? { id: row.owner_id, displayName: row.profiles?.display_name ?? "" }
      : null,
  }));
}

/**
 * Finds a profile by its address name (see lib/artist-url.ts). A dash in
 * the address can stand for a space or a dash in the name, so this matches
 * either and then checks the exact address.
 */
export async function getArtistBySlug(
  slug: string,
  client?: SupabaseClient<Database>
): Promise<Artist | null> {
  if (!/^[A-Za-z0-9._-]{1,60}$/.test(slug)) return null;
  const wanted = slug.toLowerCase();
  const supabase = client ?? createPublicClient();
  // In ilike, "_" matches any one character; escape real underscores first.
  const pattern = slug.replace(/_/g, "\\_").replace(/-/g, "_");
  const find = async (like: string) => {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, display_name, bio, avatar_url, created_at")
      .ilike("display_name", like)
      .order("created_at", { ascending: true })
      .limit(10);
    if (error) throwBusy("getArtistBySlug", error);
    return data ?? [];
  };

  let matches = (await find(pattern)).filter(
    (row) => artistSlug(row.display_name ?? "").toLowerCase() === wanted
  );
  // Chat apps and social sites treat a period at the end of a link as
  // punctuation, so "W." arrives as /artist/W (Search Console's one 404,
  // 2026-12). Only on a miss, try the name with trailing dots; the page then
  // points to the real address.
  if (matches.length === 0) {
    matches = (await find(`${pattern}.%`)).filter(
      (row) => artistSlug(row.display_name ?? "").toLowerCase().replace(/\.+$/, "") === wanted
    );
  }
  // "Ash W" and "ash-w" would share an address; the name that's spelled
  // exactly like the address wins, then the older account.
  const row =
    matches.find((r) => r.display_name?.trim().toLowerCase() === wanted) ?? matches[0];
  if (!row) return null;
  return {
    id: row.id,
    displayName: row.display_name || "Unnamed artist",
    bio: row.bio || "",
    avatarUrl: avatarUrlOrNull(row.avatar_url),
    joinedAt: row.created_at,
  };
}

/** A profile from its address: the name (see lib/artist-url.ts) or an old id link. */
export async function findArtist(
  handle: string,
  client?: SupabaseClient<Database>
): Promise<Artist | null> {
  return isUuid(handle) ? getArtistById(handle, client) : getArtistBySlug(handle, client);
}
