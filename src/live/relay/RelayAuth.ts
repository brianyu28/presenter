import { LiveCredential } from "../protocol/messages";
import type { Invite, InviteStore } from "./storage";

export interface RelayAuthOptions {
  /** The relay's secret. Required unless `open` is set. */
  readonly secret?: string | null;
  /** Lets anyone open a room that nobody has opened yet. */
  readonly open?: boolean;
  /** Where to look up invites. Without it, invites aren't accepted. */
  readonly invites?: Pick<InviteStore, "get">;
}

/** How a presenter's credential checks out for a room. */
export type ClaimResult =
  /** The credential holds the room. With a key, the room's key is the one given. */
  { readonly allowed: true; readonly key: string | null } | { readonly allowed: false };

const encoder = new TextEncoder();

/**
 * Who may open rooms on a relay. Joining a room is always open, since that's what the audience
 * does, but opening one isn't, unless the relay is open.
 *
 * On a locked relay, a room's key is derived from the relay's secret and the room's name, so the
 * relay doesn't need to store keys, and remotes only ever get the key to one room.
 */
export class RelayAuth {
  readonly open: boolean;
  private readonly secret: string | null;
  private readonly invites: Pick<InviteStore, "get"> | null;
  private hmacKey: Promise<CryptoKey> | null = null;

  constructor({ secret = null, open = false, invites }: RelayAuthOptions) {
    if (!open && (secret === null || secret.length < 16)) {
      throw new Error(
        "A relay needs a secret of at least 16 characters, unless it's open. Set PRESENTER_RELAY_SECRET, or make a new one with `presenter relay secret`.",
      );
    }
    this.secret = secret || null;
    this.open = open;
    this.invites = invites ?? null;
  }

  /** Whether rooms' keys come from the secret, rather than being made when a room opens. */
  get derivesKeys(): boolean {
    return this.secret !== null && !this.open;
  }

  /** Returns a room's key on a locked relay. */
  async roomKey(room: string): Promise<string> {
    return (await this.sign(`presenter-room:${room}`)).slice(0, 22);
  }

  /**
   * Checks a presenter's credential for a room: the secret, an invite that covers the room, or on
   * a locked relay, the room's key. Open relays keep rooms' keys themselves, so they check them.
   */
  async claim(room: string, credential: LiveCredential): Promise<ClaimResult> {
    if ("key" in credential) {
      return (await this.isRoomKey(room, credential.key))
        ? { allowed: true, key: credential.key }
        : { allowed: false };
    }
    const invite = "invite" in credential ? await this.verifyInvite(credential.invite) : null;
    const allowed =
      "secret" in credential
        ? this.isSecret(credential.secret)
        : invite !== null && room.startsWith(invite.prefix);
    if (!allowed) {
      return { allowed: false };
    }
    return { allowed: true, key: this.derivesKeys ? await this.roomKey(room) : null };
  }

  /** Whether this is the relay's secret, which also lets someone manage its rooms. */
  isSecret(secret: string): boolean {
    return this.secret !== null && safeEqual(secret, this.secret);
  }

  /** Whether the relay has a secret, which its admin page needs. */
  get hasSecret(): boolean {
    return this.secret !== null;
  }

  /** Checks a room's key on a locked relay. */
  async isRoomKey(room: string, key: string): Promise<boolean> {
    return this.derivesKeys && safeEqual(key, await this.roomKey(room));
  }

  /**
   * Returns the token someone presents with an invite: its id, signed with the secret, so the
   * relay only looks up invites it made.
   */
  async inviteToken(id: string): Promise<string> {
    return `${id}.${(await this.sign(`presenter-invite:${id}`)).slice(0, 22)}`;
  }

  /** Returns the invite a token is for, or `null` if it's forged, deleted or has expired. */
  async verifyInvite(token: string, now: number = Date.now()): Promise<Invite | null> {
    const [id, ...rest] = typeof token === "string" ? token.split(".") : [];
    if (this.secret === null || this.invites === null || id === undefined || rest.length !== 1) {
      return null;
    }
    if (!safeEqual(token, await this.inviteToken(id))) {
      return null;
    }
    const invite = await this.invites.get(id);
    return invite === null || (invite.expires !== null && invite.expires < now) ? null : invite;
  }

  private async sign(message: string): Promise<string> {
    if (this.secret === null) {
      throw new Error("This relay has no secret.");
    }
    this.hmacKey ??= crypto.subtle.importKey(
      "raw",
      encoder.encode(this.secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const signature = await crypto.subtle.sign("HMAC", await this.hmacKey, encoder.encode(message));
    return base64UrlEncode(new Uint8Array(signature));
  }
}

/** Returns a hash of a key, to store instead of the key itself. */
export async function hashKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(key));
  return base64UrlEncode(new Uint8Array(digest));
}

/** Returns a random string with `bytes` bytes of randomness, safe for URLs. */
export function randomToken(bytes: number = 16): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** Compares two strings in time that doesn't depend on where they differ. */
function safeEqual(a: string, b: string): boolean {
  if (typeof a !== "string") {
    return false;
  }
  let difference = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    difference |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return difference === 0;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
