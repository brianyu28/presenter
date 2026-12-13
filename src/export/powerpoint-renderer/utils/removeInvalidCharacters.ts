/**
 * Removes invisible control characters, which can't be included in a PowerPoint file. Text that's
 * copied from other apps sometimes contains them.
 */
export function removeInvalidCharacters(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, "");
}
