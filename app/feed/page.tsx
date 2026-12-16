import { FeedPage, feedMetadata } from "@/components/feed-page";
import { feedShown } from "@/lib/feed";

export const metadata = feedMetadata;

// The home feed filtered by tag (/?tag=, from the tags on a painting) or
// longer than the first screen (/?shown=, the Load more link search engines
// follow). Built per request; next.config.ts sends those addresses here.
export default async function FilteredFeed({
  searchParams,
}: {
  searchParams: Promise<{ tag?: string; challenge?: string; shown?: string }>;
}) {
  const { tag, challenge, shown } = await searchParams;
  return (
    <FeedPage
      // Same cap as the load-more action (app/actions/feed.ts): real slugs are short.
      tag={typeof tag === "string" ? tag.slice(0, 100) : undefined}
      challenge={typeof challenge === "string" ? challenge : undefined}
      shown={feedShown(shown)}
    />
  );
}
