import { getVariableNames } from "./scopes";
import { SourceModule } from "./SourceModules";

/**
 * Returns a name that nothing in a file uses yet, by adding a number to the end if it's needed.
 * Other names can also be taken, by code that's about to be added.
 */
export function getUnusedName(
  module: SourceModule,
  name: string,
  takenNames: Iterable<string> = [],
): string {
  // Properties can have the same name as a variable, like `Theme.Color`
  const usedNames = getVariableNames(module);
  for (const takenName of takenNames) {
    usedNames.add(takenName);
  }
  for (let number = 1; ; number++) {
    const candidate = number === 1 ? name : `${name.replace(/\d+$/, "")}${number}`;
    if (!usedNames.has(candidate) && !RESERVED_NAMES.has(candidate)) {
      return candidate;
    }
  }
}

const RESERVED_NAMES = new Set(
  (
    "break case catch class const continue debugger default delete do else enum export extends " +
    "false finally for function if import in instanceof let new null package return static super " +
    "switch this throw true try typeof var void while with yield await interface public private " +
    "protected implements"
  ).split(" "),
);

/** Returns words as a name like `QuarterlyResults`. */
export function getPascalCase(text: string): string {
  const name = text
    .normalize("NFKD")
    .replace(/[̀-ͯ'’]/g, "")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join("");
  return /^\d/.test(name) ? `_${name}` : name;
}

/** Returns what to call a variable for something that a function creates. */
export function getVariableName(functionName: string): string {
  // A function like `createBadge` makes a badge
  const name = functionName.replace(/^(create|make|build|get)(?=[A-Z])/, "");
  // Keeps acronyms together, so that `SVGIcon` is `svgIcon`
  return name.replace(/^[A-Z]+(?![a-z])|^[A-Z]/, (start) => start.toLowerCase());
}
