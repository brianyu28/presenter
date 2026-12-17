/**
 * Imports an optional package, which presentations install themselves when they need it. Throws an
 * error with the given message, saying how to install it, if it isn't installed.
 *
 * `getRequired` returns values that the package must have, since production builds by Vite replace
 * a missing package with an empty module rather than failing.
 */
export async function importOptionalPackage<T>(
  missingMessage: string,
  load: () => Promise<T>,
  getRequired: (modules: T) => unknown[],
): Promise<T> {
  let modules: T;
  try {
    modules = await load();
  } catch (error) {
    throw new Error(missingMessage, { cause: error });
  }

  if (getRequired(modules).some((value) => value === undefined)) {
    throw new Error(missingMessage);
  }
  return modules;
}
