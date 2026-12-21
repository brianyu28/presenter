import { isValidRoomName } from "../protocol/messages";

/** A path that relays serve. */
export type RelayRoute =
  | { readonly kind: "socket"; readonly room: string }
  | { readonly kind: "audience"; readonly room: string }
  | { readonly kind: "remote"; readonly room: string }
  | { readonly kind: "admin" }
  | { readonly kind: "home" };

/** A path of a relay's admin API, which manages rooms and invites. */
export type AdminRoute =
  | { readonly kind: "rooms" }
  | { readonly kind: "room"; readonly room: string }
  | { readonly kind: "invites" }
  | { readonly kind: "invite"; readonly id: string };

const ROUTE_PATTERN = /^\/(socket|r|remote)\/([^/]+)\/?$/;

/** Returns which relay path a URL's path is, relative to the relay's base, or `null` if none. */
export function matchRelayPath(pathname: string): RelayRoute | null {
  if (pathname === "/" || pathname === "") {
    return { kind: "home" };
  }
  if (pathname === "/admin" || pathname === "/admin/") {
    return { kind: "admin" };
  }
  const match = ROUTE_PATTERN.exec(pathname);
  if (match === null) {
    return null;
  }
  // Room names never need decoding, and decoding malformed paths would throw
  const room = match[2] ?? "";
  if (!isValidRoomName(room)) {
    return null;
  }
  switch (match[1]) {
    case "socket":
      return { kind: "socket", room };
    case "r":
      return { kind: "audience", room };
    default:
      return { kind: "remote", room };
  }
}

/** Where a relay's admin API is, under its base URL. */
export const ADMIN_API_PATH = "/admin/api";
const ADMIN_PATTERN = /^\/admin\/api\/(rooms|invites)(?:\/([^/]+))?$/;
const INVITE_ID_PATTERN = /^[\w-]{1,32}$/;

/** Returns which admin API path a URL's path is, or `null` if it's not one. */
export function matchAdminPath(pathname: string): AdminRoute | null {
  const [, collection, item] = ADMIN_PATTERN.exec(pathname) ?? [];
  if (collection === "rooms") {
    if (item === undefined) {
      return { kind: "rooms" };
    }
    return isValidRoomName(item) ? { kind: "room", room: item } : null;
  }
  if (collection === "invites") {
    if (item === undefined) {
      return { kind: "invites" };
    }
    return INVITE_ID_PATTERN.test(item) ? { kind: "invite", id: item } : null;
  }
  return null;
}
