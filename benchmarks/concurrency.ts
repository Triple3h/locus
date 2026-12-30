export function concurrency(value: string | number) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > 32) {
    throw new Error("--concurrency must be an integer from 1 to 32");
  }
  return n;
}

export async function mapConcurrent<T, R>(
  items: T[], limit: number, run: (item: T, slot: number, signal: AbortSignal) => Promise<R>,
): Promise<R[]> {
  const size = Math.min(items.length, concurrency(limit));
  const controller = new AbortController();
  const results: R[] = [];
  let next = 0;
  async function consume(slot: number) {
    while (!controller.signal.aborted && next < items.length) {
      const index = next++;
      try {
        results[index] = await run(items[index]!, slot, controller.signal);
      } catch (error) {
        controller.abort(error);
      }
    }
  }
  // Let active jobs clean up their vaults or persist replies before reporting a failure.
  await Promise.all(Array.from({ length: size }, (_, i) => consume(i)));
  controller.signal.throwIfAborted();
  return results;
}
