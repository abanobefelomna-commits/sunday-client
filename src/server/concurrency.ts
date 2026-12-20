/**
 * Run `worker` over `items` with at most `limit` in flight. No new item is
 * started after `deadlineMs` (epoch milliseconds); the items that were not
 * started are returned so the caller can report them as skipped.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
  deadlineMs: number = Number.POSITIVE_INFINITY,
): Promise<{ results: R[]; skipped: T[] }> {
  const results: R[] = [];
  const skipped: T[] = [];
  let next = 0;
  const lanes = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      if (Date.now() >= deadlineMs) {
        skipped.push(items[index]);
        continue;
      }
      results.push(await worker(items[index]));
    }
  });
  await Promise.all(lanes);
  return { results, skipped };
}
