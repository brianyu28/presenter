/**
 * Returns the options that have a value, so that passing `undefined` for one keeps its default
 * instead of replacing it.
 */
export function defined<T extends object>(options: T | null | undefined): T {
  if (options === null || options === undefined) {
    return {} as T;
  }
  if (!Object.values(options).includes(undefined)) {
    return options;
  }
  return Object.fromEntries(
    Object.entries(options).filter(([, value]) => value !== undefined),
  ) as T;
}
