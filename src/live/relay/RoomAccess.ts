import { JoinMessage } from "../protocol/messages";
import { isRoomKey, randomToken, RelayAuth, RoomOwner, safeEqual } from "./RelayAuth";
import { RoomMeta } from "./RoomData";

/** Decides who may open a room, and who may control it. */
export class RoomAccess {
  constructor(
    private readonly name: string,
    private readonly auth: RelayAuth,
  ) {}

  /**
   * Returns whose the room is and its key, for a presenter who may open it, or `null` for one who
   * may not. An invite opens new rooms, and ones that the same invite opened before.
   */
  async open(
    meta: RoomMeta | null,
    message: JoinMessage,
  ): Promise<Pick<RoomMeta, "owner" | "key"> | null> {
    const identity = await this.auth.identify(this.name, message.credential);

    if (meta === null) {
      const owner: RoomOwner | null = identity ?? (this.auth.open ? { type: "open" } : null);
      return owner === null
        ? null
        : { owner, key: isRoomKey(message.key) ? message.key : randomToken() };
    }

    const { owner, key } = meta;
    if (await this.auth.isAllowed(owner)) {
      const isOwner =
        identity?.type === "secret" ||
        (identity?.type === "invite" && owner.type === "invite" && identity.id === owner.id) ||
        safeEqual(message.key, key);
      return isOwner ? { owner, key } : null;
    }
    // Whoever had the room can't open it any more, and knows its key, so it gets a new one
    return identity?.type === "secret" ? { owner: identity, key: randomToken() } : null;
  }

  whyNotOpened(meta: RoomMeta | null, { credential }: JoinMessage): string {
    const advice = "give the presentation's `live` option a different `room`.";
    if (this.auth.open) {
      return `Someone else has opened a room with this name, so ${advice}`;
    }
    if (credential === undefined) {
      return "Opening this room needs the relay's secret, or an invite.";
    }
    const reason = "That relay secret or invite can't open this room.";
    return meta === null ? reason : `${reason} If it's someone else's, ${advice}`;
  }

  /** Whether a remote's key controls the room, which it does until whose room it is changes. */
  async canControl(meta: RoomMeta, key: unknown): Promise<boolean> {
    return safeEqual(key, meta.key) && (await this.auth.isAllowed(meta.owner));
  }
}
