import { isValidRoomName, LIVE_PROTOCOL_VERSION } from "../protocol/messages";
import { RoomExport, RoomSummary } from "./LiveRoom";
import type { RelayPage } from "./pages";
import { randomToken, RelayAuth } from "./RelayAuth";
import { AdminRoute } from "./routes";
import type { Invite, InviteStore } from "./storage";

declare const __PRESENTER_VERSION__: string | undefined;

/** The version of Presenter.js this relay runs. */
export const RELAY_VERSION: string =
  typeof __PRESENTER_VERSION__ === "string" ? __PRESENTER_VERSION__ : "development";

/** What a platform does for a relay's admin. */
export interface RelayAdmin {
  /** How long rooms are kept after their presenter leaves, in milliseconds, or `null` for ever. */
  readonly expireAfter: number | null;
  /** Whether rooms and invites outlast the relay restarting. */
  readonly persistent: boolean;
  readonly invites: Pick<InviteStore, "list" | "put">;
  /** Returns every room with stored data, most recently used first. */
  listRooms(): Promise<RoomSummary[]>;
  /** Returns a room's responses and what its audience was shown, or `null` if it has no data. */
  exportRoom(name: string): Promise<RoomExport | null>;
  /** Deletes a room's data and disconnects everyone in it, returning whether it had any. */
  deleteRoom(name: string): Promise<boolean>;
  /**
   * Deletes an invite, returning whether there was one, and disconnects presenters and remotes from
   * the rooms it opened.
   */
  revokeInvite(id: string): Promise<boolean>;
}

/** What the admin page shows about the relay itself. */
export interface RelayInfo {
  /** The version of Presenter.js the relay runs. */
  readonly version: string;
  readonly protocol: number;
  /** Whether anyone can open rooms, without the secret. */
  readonly open: boolean;
  readonly expireAfter: number | null;
  readonly persistent: boolean;
}

/** What the admin API returns when listing rooms. */
export interface AdminRooms {
  readonly relay: RelayInfo;
  readonly rooms: readonly RoomSummary[];
}

/** An invite as the admin API returns it, with the token its holder presents. */
export interface AdminInvite extends Invite {
  readonly token: string;
}

/** What the admin API takes to make an invite. */
export interface NewInvite {
  readonly name: string;
  readonly prefix?: string;
  /** When it stops working, in milliseconds since 1970, or `null` for never. */
  readonly expires?: number | null;
}

/** A response from the admin API, in a form any platform can send. */
export type AdminResponse = RelayPage;

/**
 * Answers a request to a relay's admin API. Only the relay's secret, as a bearer token, can use
 * it; invites and room keys can't.
 */
export async function handleAdminRequest(
  route: AdminRoute,
  request: {
    readonly method: string;
    readonly authorization: string | null;
    /** Reads the request's body, for requests that make something. */
    readonly body: () => Promise<string>;
  },
  auth: RelayAuth,
  admin: RelayAdmin,
): Promise<AdminResponse> {
  if (!auth.hasSecret) {
    return json(403, { error: "This relay has no secret, so it can't be managed." });
  }
  const token = /^Bearer\s+(.+)$/i.exec(request.authorization ?? "")?.[1]?.trim() ?? "";
  if (!auth.isSecret(token)) {
    return json(401, { error: "That isn't the relay's secret." });
  }

  if (route.kind === "rooms" && request.method === "GET") {
    const body: AdminRooms = {
      relay: {
        version: RELAY_VERSION,
        protocol: LIVE_PROTOCOL_VERSION,
        open: auth.open,
        expireAfter: admin.expireAfter,
        persistent: admin.persistent,
      },
      rooms: await admin.listRooms(),
    };
    return json(200, body);
  }
  if (route.kind === "room" && request.method === "GET") {
    const data = await admin.exportRoom(route.room);
    return data === null ? json(404, { error: "No such room." }) : json(200, data);
  }
  if (route.kind === "room" && request.method === "DELETE") {
    const deleted = await admin.deleteRoom(route.room);
    return deleted ? json(200, { deleted: route.room }) : json(404, { error: "No such room." });
  }
  if (route.kind === "invites" && request.method === "GET") {
    const invites = await admin.invites.list();
    return json(200, {
      invites: await Promise.all(invites.map((invite) => withToken(auth, invite))),
    });
  }
  if (route.kind === "invites" && request.method === "POST") {
    const invite = parseNewInvite(await request.body());
    if (typeof invite === "string") {
      return json(400, { error: invite });
    }
    await admin.invites.put(invite);
    return json(201, await withToken(auth, invite));
  }
  if (route.kind === "invite" && request.method === "DELETE") {
    const deleted = await admin.revokeInvite(route.id);
    return deleted ? json(200, { deleted: route.id }) : json(404, { error: "No such invite." });
  }
  return json(405, { error: "That isn't something the admin API does." });
}

async function withToken(auth: RelayAuth, invite: Invite): Promise<AdminInvite> {
  return { ...invite, token: await auth.inviteToken(invite.id) };
}

/** Returns the invite a request asks for, or what's wrong with it. */
function parseNewInvite(body: string, now: number = Date.now()): Invite | string {
  let request: Partial<NewInvite>;
  try {
    request = JSON.parse(body) as Partial<NewInvite>;
  } catch {
    return "Send the invite as JSON.";
  }
  const name = typeof request.name === "string" ? request.name.trim() : "";
  const prefix = request.prefix ?? "";
  const expires = request.expires ?? null;
  if (name.length === 0 || name.length > 60) {
    return "Give the invite a name, up to 60 characters.";
  }
  if (typeof prefix !== "string" || (prefix !== "" && !isValidRoomName(prefix))) {
    return "A prefix is the start of a room's name: lowercase letters, digits and dashes.";
  }
  if (expires !== null && (typeof expires !== "number" || !(expires > now))) {
    return "An invite has to expire in the future, or never.";
  }
  return { id: randomToken(6), name, prefix, created: now, expires };
}

function json(status: number, body: unknown): AdminResponse {
  return {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    body: JSON.stringify(body),
  };
}
