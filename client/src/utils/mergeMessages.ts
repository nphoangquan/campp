/** The server's page size for channel and direct messages. */
export const PAGE = 50;

/**
 * Bring a list kept in memory up to date with the server's newest page: what was sent, edited or
 * deleted meanwhile is right again. Older messages stay only when they join up with the page (else
 * there'd be a silent hole). `known` is what the list held when the page was asked for, so a
 * message that arrived live during the request isn't mistaken for a deleted one.
 */
export function mergeLatest<T extends { _id: string }>(have: T[], latest: T[], known: Set<string>) {
  const sending = have.filter((m) => m._id.startsWith('temp-'));
  const real = have.filter((m) => !m._id.startsWith('temp-'));
  const first = latest[0]?._id ?? '';
  const ids = new Set(latest.map((m) => m._id));
  const joins = latest.length >= PAGE && real.some((m) => m._id >= first);
  const older = joins ? real.filter((m) => m._id < first) : [];
  const arrived = real.filter((m) => !ids.has(m._id) && !known.has(m._id));
  return { list: [...older, ...latest, ...arrived, ...sending], joins };
}
