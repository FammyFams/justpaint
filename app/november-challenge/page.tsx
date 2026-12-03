import { ChallengePage, challengeMetadata } from "@/components/challenge-page";
import { NOVEMBER } from "@/lib/challenges";

export const metadata = challengeMetadata(NOVEMBER);

// Cached and the same for everyone. The month is over, so nothing changes by
// date: entries added or removed still show right away (lib/revalidate.ts),
// and heart counts can wait.
export const revalidate = 2592000;

export default function NovemberChallengePage() {
  return <ChallengePage challenge={NOVEMBER} />;
}
