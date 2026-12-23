/**
 * The relay for live presentations, for any platform with WebSockets. It has no Node or browser
 * dependencies. `presenter relay` runs it on Node, and `presenter/relay/cloudflare` on Cloudflare.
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
export type { BoardItem, LiveResponse, LogEntry, OwnQuestion } from "../protocol/log";
export { ResponseLog } from "../protocol/log";
export type {
  AudienceState,
  ClientMessage,
  ErrorSubject,
  HelloMessage,
  LiveAudience,
  LiveCredential,
  LiveErrorCode,
  LiveNames,
  LiveRole,
  Presence,
  ReactionEvent,
  ReactionTotals,
  RelayLimits,
  ServerMessage,
} from "../protocol/messages";
export {
  CLOSE_CODES,
  isSupportedProtocol,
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
  RoomSummary,
} from "./LiveRoom";
export { LiveRoom, refuseConnection } from "./LiveRoom";
export type { RelayPage } from "./pages";
export { NOT_FOUND_PAGE, relayPage } from "./pages";
export { parseDuration } from "./parseDuration";
export type { ConnectionHandlers, RelayOptions } from "./Relay";
export { DEFAULT_EXPIRE_AFTER, DEFAULT_RELAY_LIMITS, Relay } from "./Relay";
export type { RelayAuthOptions, RoomOwner } from "./RelayAuth";
export { RelayAuth } from "./RelayAuth";
export { DEFAULT_ROOM_ENTRIES, type RoomMeta } from "./RoomData";
export type { AdminRoute, RelayRoute } from "./routes";
export { ADMIN_API_PATH, matchAdminPath, matchRelayPath } from "./routes";
export type { Invite, InviteStore, RelayStorage, RoomStorage } from "./storage";
export { createInviteStore, createMemoryStorage } from "./storage";
