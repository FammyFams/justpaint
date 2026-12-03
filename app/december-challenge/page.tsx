import { ChallengePage, challengeMetadata } from "@/components/challenge-page";
import { DECEMBER } from "@/lib/challenges";

export const metadata = challengeMetadata(DECEMBER);

// Cached and the same for everyone. New entries show right away
// (lib/revalidate.ts); today's prompt turns over within an hour of
// midnight Pacific, or with the first entry after it.
export const revalidate = 3600;

export default function DecemberChallengePage() {
  return <ChallengePage challenge={DECEMBER} />;
}
