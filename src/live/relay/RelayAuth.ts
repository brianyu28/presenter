import type { Invite, InviteStore } from "./storage";

export interface RelayAuthOptions {
  /** The relay's secret. Required unless `open` is set. */
  readonly secret?: string | null;
  /** Lets anyone open a room that nobody has opened yet. */
  readonly open?: boolean;
  /** Where to look up invites. Without it, invites aren't accepted. */
  readonly invites?: Pick<InviteStore, "get">;
}

/**
 * Whose a room is: someone with the relay's secret, whoever holds an invite, or anyone, if an open
 * relay let them open it without either.
 */
export type RoomOwner =
  /** With a fingerprint of the secret, since changing it should stop the room's key from working. */
  | { readonly type: "secret"; readonly fingerprint: string }
  | { readonly type: "invite"; readonly id: string }
  | { readonly type: "open" };

const encoder = new TextEncoder();

/**
 * Who may open rooms on a relay. Joining a room is always open, since that's what the audience
 * does, but opening one isn't, unless the relay is open.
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

  /**
   * Returns who a presenter's credential shows them to be, as the owner they'd be of a new room, or
   * `null` if it's wrong or an invite that doesn't cover the room.
   */
  async identify(room: string, credential: unknown): Promise<RoomOwner | null> {
    if (typeof credential !== "object" || credential === null) {
      return null;
    }
    const { secret, invite: token } = credential as { secret?: unknown; invite?: unknown };
    if (secret !== undefined) {
      return this.isSecret(secret)
        ? { type: "secret", fingerprint: await this.getFingerprint() }
        : null;
    }
    const invite = await this.verifyInvite(token);
    return invite !== null && room.startsWith(invite.prefix)
      ? { type: "invite", id: invite.id }
      : null;
  }

  /** Whether a room's owner may still open it, so that its key still works. */
  async isAllowed(owner: RoomOwner): Promise<boolean> {
    switch (owner.type) {
      case "secret":
        return this.secret !== null && owner.fingerprint === (await this.getFingerprint());
      case "invite":
        return (await this.findInvite(owner.id)) !== null;
      case "open":
        return this.open;
    }
  }

  /** Whether this is the relay's secret, which also lets someone manage its rooms. */
  isSecret(secret: unknown): boolean {
    return this.secret !== null && safeEqual(secret, this.secret);
  }

  /** Whether the relay has a secret, which its admin page needs. */
  get hasSecret(): boolean {
    return this.secret !== null;
  }

  /**
   * Returns the token someone presents with an invite: its id, signed with the secret, so the
   * relay only looks up invites it made.
   */
  async inviteToken(id: string): Promise<string> {
    return `${id}.${(await this.sign(`presenter-invite:${id}`)).slice(0, 22)}`;
  }

  /** Returns the invite a token is for, or `null` if it's forged, deleted or has expired. */
  async verifyInvite(token: unknown): Promise<Invite | null> {
    const [id, ...rest] = typeof token === "string" ? token.split(".") : [];
    if (this.secret === null || id === undefined || rest.length !== 1) {
      return null;
    }
    return safeEqual(token, await this.inviteToken(id)) ? this.findInvite(id) : null;
  }

  /** Returns a string that only this secret has, which doesn't reveal the secret. */
  private async getFingerprint(): Promise<string> {
    return (await this.sign("presenter-room-owner")).slice(0, 22);
  }

  private async findInvite(id: string): Promise<Invite | null> {
    const invite = this.secret === null ? null : ((await this.invites?.get(id)) ?? null);
    return invite === null || (invite.expires !== null && invite.expires <= Date.now())
      ? null
      : invite;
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

/** Returns a random string with `bytes` bytes of randomness, safe for URLs. */
export function randomToken(bytes: number = 16): string {
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(bytes)));
}

const ROOM_KEY_PATTERN = /^[\w-]{22,64}$/;

/** Whether a string can be a room's key: at least as long as ones from `randomToken`. */
export function isRoomKey(key: unknown): key is string {
  return typeof key === "string" && ROOM_KEY_PATTERN.test(key);
}

/** Compares two strings in time that doesn't depend on where they differ. */
export function safeEqual(a: unknown, b: string): boolean {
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
