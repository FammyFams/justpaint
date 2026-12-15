"use client";

import { useEffect, useRef, useState } from "react";
import { artistHref } from "@/lib/artist-url";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AdminAccount } from "@/components/admin-account";
import { adminDeleteCommentsAction, adminLatestCommentsAction } from "@/app/actions/admin";
import type { AdminComment, CommentCursor } from "@/lib/admin-comments";
import { formatDateTime } from "@/lib/format";

const POLL_MS = 10_000;

export interface AuthorReview {
  id: string;
  name: string;
  rows: AdminComment[];
  hasMore: boolean;
  cursors: CommentCursor[];
}

// Checks for new comments every 10 seconds while the tab is open and in
// view. New ones slide in at the top with a highlight.
export function AdminCommentFeed({ initialComments, initialReview }: {
  initialComments: AdminComment[];
  initialReview?: AuthorReview;
}) {
  const [comments, setComments] = useState(initialComments);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<AuthorReview | null>(initialReview ?? null);
  const [selected, setSelected] = useState<string[]>([]);
  const rows = review?.rows ?? comments;
  const revision = useRef(0);
  const known = useRef(new Set(initialComments.map((c) => c.id)));

  async function reviewAuthor(id: string, name: string, cursors: CommentCursor[] = []) {
    setBusy(true);
    try {
      const result = await adminLatestCommentsAction(id, cursors.at(-1));
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      setSelected([]);
      setReview({ id, name, rows: result.comments, hasMore: result.hasMore, cursors });
    } catch {
      toast.error("Couldn't load comments. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteComments(items: AdminComment[]) {
    if (!items.length) return;
    const first = items[0];
    const label = items.length === 1 ? "this comment" : `${items.length} selected comments`;
    const preview = items.length === 1 ? `\n\n${first.body}` : "";
    if (!window.confirm(`Delete ${label} by ${first.authorName}? This can't be undone.${preview}`)) return;
    const ids = items.map((c) => c.id);
    setBusy(true);
    try {
      const result = await adminDeleteCommentsAction(first.authorId, ids);
      if ("error" in result) {
        toast.error(result.error);
        return;
      }
      // Ignore any poll that started before the deletion finished.
      revision.current++;
      setComments((prev) => prev.filter((c) => !ids.includes(c.id)));
      if (initialReview && review) {
        const remaining = review.rows.filter((c) => !ids.includes(c.id));
        if (!remaining.length && review.hasMore) {
          await reviewAuthor(review.id, review.name, review.cursors);
        } else {
          setReview({ ...review, rows: remaining });
        }
      } else {
        setReview(null);
      }
      setSelected([]);
      toast.success(ids.length === 1 ? "Comment deleted." : "Selected comments deleted.");
    } catch {
      toast.error("Couldn't delete. Try again.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (review) return;
    let stopped = false;

    async function poll() {
      if (document.visibilityState !== "visible") return;
      try {
        const before = revision.current;
        const result = await adminLatestCommentsAction();
        if (stopped || before !== revision.current) return;
        if ("error" in result) {
          setFailed(true);
          return;
        }
        setFailed(false);
        const added = result.comments.filter((c) => !known.current.has(c.id)).map((c) => c.id);
        added.forEach((id) => known.current.add(id));
        if (added.length > 0) setFresh((prev) => new Set([...prev, ...added]));
        setComments(result.comments);
      } catch {
        if (!stopped) setFailed(true);
      }
    }

    const timer = setInterval(poll, POLL_MS);
    // Catch up right away when coming back to the tab.
    const onVisible = () => {
      if (document.visibilityState === "visible") poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [review]);

  return (
    <>
      {review ? (
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
          {!initialReview && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setReview(null)}>
              Back to live feed
            </Button>
          )}
          <span className="break-words">Comments by {review.name}</span>
          {review.cursors.length > 0 && (
            <Button size="sm" variant="outline" disabled={busy}
              onClick={() => reviewAuthor(review.id, review.name, review.cursors.slice(0, -1))}>
              Newer comments
            </Button>
          )}
          {review.hasMore && rows.length > 0 && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => {
              const { id, createdAt } = rows[rows.length - 1];
              void reviewAuthor(review.id, review.name, [...review.cursors, { id, createdAt }]);
            }}>
              Older comments
            </Button>
          )}
          {rows.length > 0 && (
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                disabled={busy}
                checked={selected.length === rows.length}
                onChange={(e) => setSelected(e.target.checked ? rows.map((c) => c.id) : [])}
              />
              Select all shown
            </label>
          )}
          <Button
            size="sm"
            variant="destructive"
            disabled={busy || !selected.length}
            onClick={() => deleteComments(rows.filter((c) => selected.includes(c.id)))}
          >
            {busy ? "Deleting..." : `Delete selected (${selected.length})`}
          </Button>
          <AdminAccount authorId={review.id} />
        </div>
      ) : (
      <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
        <span
          className={`size-2 rounded-full ${failed ? "bg-destructive" : "animate-pulse bg-green-600"}`}
          aria-hidden
        />
        {failed ? "Can't reach the server. Still trying." : "Live: checks every 10 seconds."}
      </p>
      )}

      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">
          {review?.cursors.length ? "No older comments." : "No comments yet."}
        </p>
      ) : (
        <ul key={review?.cursors.length ?? "feed"} className="mt-4 max-h-[32rem] divide-y divide-border overflow-y-auto rounded-sm border border-border">
          {rows.map((c) => (
            <li
              key={c.id}
              className={`p-3 text-sm transition-colors duration-1000 ${fresh.has(c.id) ? "bg-primary/10" : ""}`}
            >
              {review ? (
                <input
                  className="float-left mr-3 mt-1 size-4"
                  type="checkbox"
                  disabled={busy}
                  aria-label={`Select comment on ${c.paintingTitle}: ${c.body}`}
                  checked={selected.includes(c.id)}
                  onChange={(e) => setSelected(e.target.checked
                    ? [...selected, c.id]
                    : selected.filter((id) => id !== c.id))}
                />
              ) : (
                <div className="flex sm:float-right sm:ml-2">
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => reviewAuthor(c.authorId, c.authorName)}>
                    Review author
                  </Button>
                  <Button
                    className="text-destructive"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    aria-label={`Delete comment by ${c.authorName} on ${c.paintingTitle}`}
                    onClick={() => deleteComments([c])}
                  >
                    Delete
                  </Button>
                </div>
              )}
              <p className="break-words text-muted-foreground">
                <Link href={artistHref({ id: c.authorId, displayName: c.authorName })} prefetch={false} className="font-medium text-foreground hover:underline">
                  {c.authorName}
                </Link>{" "}
                on{" "}
                <Link href={`/painting/${c.paintingId}`} prefetch={false} className="hover:underline">
                  {c.paintingTitle}
                </Link>{" "}
                · {formatDateTime(c.createdAt)}
              </p>
              <p className="mt-1 whitespace-pre-line break-words">{c.body}</p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
