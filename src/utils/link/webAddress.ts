import { Link } from "../../types/Link";

/** Protocols whose addresses can have code or a whole page in them, rather than where to find one. */
const UNSAFE_PROTOCOLS = ["data:", "javascript:", "vbscript:"];

/** An address without a protocol, like `localhost:3000`, though the part before the port looks like one. */
const HOST_WITH_PORT = /^(localhost|[\w-]+(\.[\w-]+)+):\d/i;

/**
 * Returns how an address starts, like `https:`, or `null` for one that isn't a whole address, like
 * a path to a page on the same website.
 */
export function getProtocol(address: string): string | null {
  if (HOST_WITH_PORT.test(address)) {
    return null;
  }
  try {
    return new URL(address).protocol;
  } catch {
    return null;
  }
}

/** Returns a link, or `null` if there isn't one or it would run code, like a live value could. */
export function getUsableLink(link: Link | null | undefined): Link | null {
  const isUsable =
    typeof link !== "string" ||
    (link !== "" && !UNSAFE_PROTOCOLS.includes(getProtocol(link) ?? ""));
  return link != null && isUsable ? link : null;
}
