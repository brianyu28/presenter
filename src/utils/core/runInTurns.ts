/** Runs something for each item, with only so many of them running at once, starting in order. */
export async function runInTurns<T>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<void>,
): Promise<void> {
  const remaining = items.values();
  const runRemaining = async () => {
    for (const item of remaining) {
      await run(item);
    }
  };
  await Promise.all(Array.from({ length: limit }, runRemaining));
}
