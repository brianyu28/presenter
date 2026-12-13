/** Whether an image's source is a full URL, rather than a path. */
export function isUrl(source: string): boolean {
  return /^(data:|blob:|[a-z][a-z0-9+.-]*:\/\/)/i.test(source);
}
