/**
 * Removes the indentation that every line has in common, so that Markdown can be indented along with
 * the code around it. Only applies to text that starts on a new line, e.g. after a backtick.
 */
export function removeIndentation(source: string): string {
  if (!/^[ \t]*\r?\n/.test(source)) {
    return source;
  }

  const lines = source.split(/\r?\n/);
  const indentations = lines
    .filter((line) => line.trim() !== "")
    .map((line) => line.length - line.trimStart().length);
  const indentation = Math.min(...indentations);
  return lines.map((line) => line.slice(indentation)).join("\n");
}
