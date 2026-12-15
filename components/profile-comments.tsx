"use client";

import { useEffect, useState } from "react";
import { adminLatestCommentsAction } from "@/app/actions/admin";
import { useViewer } from "@/components/viewer";
import { Button } from "@/components/ui/button";
import { AdminCommentFeed, type AuthorReview } from "@/components/admin-comment-feed";

type Props = { authorId: string; name: string };

export function ProfileComments(props: Props) {
  const { admin } = useViewer();
  return admin ? <History {...props} /> : null;
}

function History({ authorId, name }: Props) {
  const [review, setReview] = useState<AuthorReview | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = await adminLatestCommentsAction(authorId);
        if (!active) return;
        if ("error" in result) setFailed(true);
        else setReview({ id: authorId, name, rows: result.comments, hasMore: result.hasMore, cursors: [] });
      } catch {
        if (active) setFailed(true);
      }
    }
    void load();
    return () => { active = false; };
  }, [authorId, name, attempt]);

  return (
    <section className="mb-10">
      <h2 className="font-heading text-2xl italic">Comment history</h2>
      {review ? (
        <AdminCommentFeed initialComments={[]} initialReview={review} />
      ) : failed ? (
        <p className="mt-2 text-sm" role="alert">
          Couldn&rsquo;t load comments.{" "}
          <Button size="sm" variant="outline" onClick={() => {
            setFailed(false);
            setAttempt((n) => n + 1);
          }}>Try again</Button>
        </p>
      ) : (
        <p className="mt-2 text-sm" role="status">Loading comments...</p>
      )}
    </section>
  );
}
