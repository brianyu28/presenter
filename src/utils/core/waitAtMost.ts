/**
 * Waits for a promise to resolve, but for no longer than the given number of milliseconds.
 * Returns whether the promise resolved in time.
 */
export async function waitAtMost(
  promise: Promise<unknown>,
  milliseconds: number,
): Promise<boolean> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<false>((resolve) => {
    timeoutId = setTimeout(() => resolve(false), milliseconds);
  });

  try {
    return await Promise.race([promise.then(() => true), timeout]);
  } finally {
    clearTimeout(timeoutId);
  }
}
