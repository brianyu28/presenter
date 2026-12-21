/**
 * The relay for live talks, for any platform with WebSockets. It has no Node or browser
 * dependencies, so Cloudflare Workers can use it as it is; `presenter relay` runs it on Node.
 */
export type {
  BuildPosition,
  CommandChannel,
  DeckChannel,
  PointerChannel,
  PreviewChannel,
  RemoteChannel,
  RemoteInput,
} from "../protocol/channels";
export { CHANNELS } from "../protocol/channels";
export type { InputKind, InputSpec } from "../protocol/inputs";
export { normalizeResponse } from "../protocol/inputs";
export type { BoardItem, LiveResponse, LogEntry } from "../protocol/log";
export { ResponseLog } from "../protocol/log";
export type {
  AudienceState,
  ClientMessage,
  HelloMessage,
  LiveAudience,
  LiveCredential,
  LiveErrorCode,
  LiveNames,
  LiveRole,
  Presence,
  ReactionEvent,
  RelayLimits,
  ServerMessage,
} from "../protocol/messages";
export {
  CLOSE_CODES,
  isValidRoomName,
  LIVE_PROTOCOL_VERSION,
  RELAY_PATHS,
  toRoomName,
} from "../protocol/messages";
export type {
  AdminInvite,
  AdminResponse,
  AdminRooms,
  NewInvite,
  RelayAdmin,
  RelayInfo,
} from "./admin";
export { handleAdminRequest, RELAY_VERSION } from "./admin";
export type {
  ConnectionInfo,
  LiveRoomOptions,
  RelayConnection,
  RoomExport,
  RoomMeta,
  RoomSummary,
} from "./LiveRoom";
export { DEFAULT_ROOM_ENTRIES, LiveRoom } from "./LiveRoom";
export type { RelayPage } from "./pages";
export { NOT_FOUND_PAGE, relayPage } from "./pages";
export { parseDuration } from "./parseDuration";
export type { ConnectionHandlers, RelayOptions } from "./Relay";
export { DEFAULT_EXPIRE_AFTER, DEFAULT_RELAY_LIMITS, Relay } from "./Relay";
export type { RelayAuthOptions } from "./RelayAuth";
export { RelayAuth } from "./RelayAuth";
export type { AdminRoute, RelayRoute } from "./routes";
export { ADMIN_API_PATH, matchAdminPath, matchRelayPath } from "./routes";
export type { Invite, InviteStore, RelayStorage, RoomStorage } from "./storage";
export { createInviteStore, createMemoryStorage } from "./storage";
