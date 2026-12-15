"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { adminDeleteAccountAction, adminReviewAccountAction } from "@/app/actions/admin";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Account = NonNullable<Awaited<ReturnType<typeof adminReviewAccountAction>>["account"]>;

export function AdminAccount({ authorId }: { authorId?: string }) {
  const [account, setAccount] = useState<Account | null>(null);
  const [name, setName] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);

  async function review() {
    setBusy(true);
    setConfirmation("");
    try {
      const result = await adminReviewAccountAction(authorId ? { id: authorId } : { name });
      if (result.account) setAccount(result.account);
      else toast.error(result.error);
    } catch {
      toast.error("Couldn't load the account. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!account || confirmation !== account.name) return;
    if (!window.confirm(`Permanently delete ${account.name} and all their paintings and comments?`)) return;
    setBusy(true);
    try {
      const result = await adminDeleteAccountAction(account.id, confirmation);
      if ("error" in result) {
        toast.error(result.error);
        setBusy(false);
        return;
      }
      // Reset the live feed and any open author selection as well as the post list.
      window.location.reload();
    } catch {
      toast.error("Couldn't confirm deletion. Reload to check the account.");
      setBusy(false);
    }
  }

  if (!account) {
    return (
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => {
        e.preventDefault();
        if (!busy) void review();
      }}>
        {!authorId && (
          <Input
            className="max-w-xs"
            aria-label="Account display name"
            placeholder="Exact display name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            disabled={busy}
          />
        )}
        <Button size="sm" variant="outline" type="submit" disabled={busy}>
          {busy ? "Loading..." : authorId ? "Delete account..." : "Review account"}
        </Button>
      </form>
    );
  }

  return (
    <div className="w-full space-y-2 border-l-2 border-destructive pl-3 text-sm">
      <p>
        <Link href={`/artist/${account.id}`} prefetch={false} className="font-medium underline">
          {account.name}
        </Link>{" "}
        has {account.posts} {account.posts === 1 ? "painting" : "paintings"} and{" "}
        {account.comments} {account.comments === 1 ? "comment" : "comments"}.
      </p>
      <p>
        This permanently deletes the account, its profile, all its paintings and comments,
        and anyone else&rsquo;s comments on those paintings.
      </p>
      <label className="block">
        Type <strong>{account.name}</strong> to confirm.
        <Input
          className="mt-1 max-w-xs"
          autoComplete="off"
          disabled={busy}
          value={confirmation}
          onChange={(e) => setConfirmation(e.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setAccount(null)}>
          Cancel
        </Button>
        <Button size="sm" variant="destructive" disabled={busy || confirmation !== account.name} onClick={remove}>
          {busy ? "Deleting..." : "Permanently delete account"}
        </Button>
      </div>
    </div>
  );
}
