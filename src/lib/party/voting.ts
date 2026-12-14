// Voting Chess — vote tally and decision. Pure; randomness is injected so
// the host can be authoritative (it alone rolls the tie-break and then
// broadcasts the chosen move) and the smoke test can be deterministic.

export type TallyRow = { uci: string; count: number };

// Count votes per move, ignoring votes that aren't (or are no longer) legal.
// Sorted by count desc, then UCI asc so equal tallies have a stable order.
export function tallyVotes(votes: Record<string, string>, legal?: Iterable<string>): TallyRow[] {
  const allowed = legal ? new Set(legal) : null;
  const counts = new Map<string, number>();
  for (const uci of Object.values(votes)) {
    if (!uci) continue;
    if (allowed && !allowed.has(uci)) continue;
    counts.set(uci, (counts.get(uci) ?? 0) + 1);
  }
  return Array.from(counts, ([uci, count]) => ({ uci, count })).sort(
    (a, b) => b.count - a.count || (a.uci < b.uci ? -1 : a.uci > b.uci ? 1 : 0),
  );
}

export type VoteDecision = {
  uci: string;
  // Votes the winning move received (0 when nobody voted).
  votes: number;
  // Moves that shared the top count when a tie had to be broken (empty when
  // there was a clear winner).
  tied: string[];
  // Nobody cast a legal vote — a random legal move was played.
  random: boolean;
};

function pick<T>(items: T[], rng: () => number): T {
  const i = Math.min(items.length - 1, Math.max(0, Math.floor(rng() * items.length)));
  return items[i];
}

// Most-voted legal move; a tie is broken uniformly at random among the tied
// moves; no votes → a uniformly random legal move. Null only when there is
// no legal move at all (the game is already over).
export function decideVote(
  votes: Record<string, string>,
  legalUcis: string[],
  rng: () => number,
): VoteDecision | null {
  if (legalUcis.length === 0) return null;
  const rows = tallyVotes(votes, legalUcis);
  if (rows.length === 0) {
    return { uci: pick(legalUcis, rng), votes: 0, tied: [], random: true };
  }
  const top = rows[0].count;
  const tied = rows.filter((r) => r.count === top).map((r) => r.uci);
  if (tied.length === 1) return { uci: tied[0], votes: top, tied: [], random: false };
  return { uci: pick(tied, rng), votes: top, tied, random: false };
}

// True once every listed member has a vote in. An empty member list never
// counts as "everyone voted" — the timer decides then.
export function everyoneVoted(memberIds: string[], votes: Record<string, string>): boolean {
  return memberIds.length > 0 && memberIds.every((id) => !!votes[id]);
}

// Strict majority of the team's connected members (used for team resign).
export function isMajority(count: number, members: number): boolean {
  return members > 0 && count * 2 > members;
}
