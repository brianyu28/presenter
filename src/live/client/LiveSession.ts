import { DeckHost, getDeckChannel, runDeckCommand } from "../../controller/DeckHost";
import { warnOnce } from "../../utils/core/warnOnce";
import { getSpeakerNotes } from "../../utils/slide/getSpeakerNotes";
import {
  BuildPosition,
  CHANNELS,
  CommandChannel,
  PointerChannel,
  PreviewChannel,
  RemoteChannel,
  RemoteInput,
} from "../protocol/channels";
import { INPUT_LIMITS } from "../protocol/inputs";
import { LogEntry } from "../protocol/log";
import {
  AudienceState,
  ClientMessage,
  HelloMessage,
  LIVE_PROTOCOL_VERSION,
  LiveAudience,
  LiveCredential,
  Presence,
  RELAY_PATHS,
  ServerMessage,
} from "../protocol/messages";
import { liveStore } from "../values/liveStore";
import { isLiveChangeRunning, LIVE_CHANGE_DURATION } from "../values/resolveLiveValues";
import { ResolvedLiveConfig } from "./LiveOptions";
import {
  getPageUrl,
  getSocketUrl,
  LiveSocket,
  LiveSocketError,
  LiveSocketStatus,
} from "./LiveSocket";

/** What a live session needs from the renderer that's presenting the deck. */
export interface LiveHost extends DeckHost {
  /** Returns a small image of a build, as a data URL. */
  renderImage(position: BuildPosition, width: number): string | null;
  /** Called when the session's status or details change, to update what shows them. */
  onChange(): void;
  /** Shows a reaction over the slides. */
  showReaction(emoji: string): void;
  /** Shows the remote's pointer over the slides, or hides it with `null`. */
  showPointer(pointer: PointerChannel): void;
  /** Called with what the relay says about responses, presence and reactions. */
  onRelayMessage(message: ServerMessage): void;
}

/** What the navigator's live panel shows. */
export interface LiveSessionStatus {
  /** Whether the deck is connected to its relay, or set not to be, like while rehearsing. */
  readonly live: boolean;
  readonly status: LiveSocketStatus;
  readonly error: LiveSocketError | null;
  readonly room: string;
  readonly audienceUrl: string | null;
  readonly remoteUrl: string | null;
  readonly presence: Presence;
  readonly sampleData: boolean;
  /** Whether this relay needs a secret or invite from the presenter. */
  readonly needsCredential: boolean;
  readonly canStartTunnel: boolean;
  readonly tunnelStatus: "off" | "starting" | "on" | "stopping" | "failed";
}

/** How much longer than its quickest a remote's command can take to arrive and still be followed. */
const LATE_COMMAND = 1000;
/** How close the delays of two late commands are, in milliseconds, when a clock was set */
const SAME_DELAY = 100;
/** How far apart commands arrive, at the least, when a stall isn't letting them all go at once */
const APART = 250;
/** How many remotes' connections to remember that for. */
const MAX_REMOTE_GAPS = 200;
const PREVIEW_WIDTH = 640;
const PREVIEW_DELAY = 150;
/** How often to update previews while live values change them, in milliseconds. */
const PREVIEW_REFRESH = 2000;
const NO_PRESENCE: Presence = { presenter: true, remotes: 0, viewers: 0 };

/**
 * The presenter's side of a live talk: keeps the relay up to date with the slide that's showing
 * and which inputs are open, takes commands from phone remotes, and passes responses to live
 * values.
 */
export class LiveSession {
  private readonly host: LiveHost;
  private readonly config: ResolvedLiveConfig;
  private readonly socket: LiveSocket;
  private status: LiveSocketStatus = "connecting";
  private error: LiveSocketError | null = null;
  private key: string | null = null;
  private epoch: string | null = null;
  /** The epoch of the room this is connected to, which may still have to be given its log back. */
  private relayEpoch: string | null = null;
  private publicUrl: string | null = null;
  /**
   * While the relay is being given back what it lost: whether the log it had when this joined is
   * still to come, or the one with what it was given. The first would replace this copy with nothing.
   */
  private restoring: "joining" | "sent" | null = null;
  private presence = NO_PRESENCE;
  private credential: LiveCredential | null;
  private tunnelStatus: LiveSessionStatus["tunnelStatus"] = "off";
  private tunnelUrl: string | null = null;
  private isLive: boolean;

  /** Inputs the remote opened or closed, overriding the slide. */
  private readonly overrides: Map<string, boolean>;
  private overrideSlide: number | null;
  /** The shortest time each remote's commands have taken to arrive, by its clock and this one. */
  private readonly shortestGaps = new Map<
    string,
    { shortest: number; late: { arrived: number; sent: number } | null }
  >();
  private lastAudience = "";
  private lastRemote = "";
  private previewTimer: ReturnType<typeof setTimeout> | null = null;
  private lastPreview = 0;
  private readonly unsubscribe: () => void;

  constructor(host: LiveHost, config: ResolvedLiveConfig) {
    this.host = host;
    this.config = config;
    this.credential = config.credential ?? loadStoredCredential(config);
    this.key = readStorage(storageKey(config, "key"));
    liveStore.setSampleData(config.sampleData);
    this.isLive = loadIsLive(config);
    const overrides = loadOverrides(config);
    this.overrides = new Map(overrides.inputs);
    this.overrideSlide = overrides.slide;

    this.socket = new LiveSocket({
      url: getSocketUrl(config.url, config.room),
      paused: !this.isLive,
      join: () => ({
        type: "join",
        protocol: LIVE_PROTOCOL_VERSION,
        role: "presenter",
        ...(this.credential === null ? {} : { credential: this.credential }),
        ...(this.key === null ? {} : { key: this.key }),
        ...(config.maxResponses === null ? {} : { maxEntries: config.maxResponses }),
      }),
      onMessage: (message) => this.handleMessage(message),
      onStatus: (status, error) => {
        this.status = status;
        this.error = error;
        if (status === "refused") {
          this.handleRefusal(error);
        }
        if (status === "refused" || status === "waiting") {
          this.presence = NO_PRESENCE;
          liveStore.setViewers(0);
        }
        host.onChange();
      },
    });

    // Live values changing can change what's on the slide, so previews update too
    this.unsubscribe = liveStore.subscribe(() => this.schedulePreview());

    if (config.tunnel) {
      // The dev server opened one by itself; this waits for it
      void this.startTunnel();
    }
  }

  close(): void {
    this.unsubscribe();
    this.socket.close();
    if (this.previewTimer !== null) {
      clearTimeout(this.previewTimer);
    }
    liveStore.reset();
  }

  getStatus(): LiveSessionStatus {
    const { config } = this;
    return {
      live: this.isLive,
      status: this.status,
      error: this.error,
      room: config.room,
      audienceUrl: this.getAudienceUrl(),
      remoteUrl:
        this.key === null || !this.isLive || this.epoch === null
          ? null
          : `${this.getPageUrl(RELAY_PATHS.remote(config.room))}#key=${encodeURIComponent(this.key)}`,
      presence: this.presence,
      sampleData: liveStore.isSampleData,
      needsCredential:
        this.status === "refused" &&
        this.error?.code === "not-allowed" &&
        !config.hasProvidedCredential,
      canStartTunnel: config.tunnelPath !== null,
      tunnelStatus: this.tunnelStatus,
    };
  }

  /**
   * Connects to the relay, or disconnects from it, like while rehearsing. Going off closes every
   * input on the audience's phones first. This lasts through reloads of this tab.
   */
  setLive(live: boolean): void {
    if (live === this.isLive) {
      return;
    }
    this.isLive = live;
    storeIsLive(this.config, live);
    if (live) {
      this.socket.resume();
    } else {
      this.send({ type: "audience", audience: { ...this.getAudience(), inputs: [] } });
      this.lastAudience = "";
      this.socket.pause();
      this.presence = NO_PRESENCE;
      liveStore.setViewers(0);
      liveStore.setAudienceUrl(null);
    }
    this.host.onChange();
  }

  /** Shows sample data instead of real responses, or stops, until the deck reloads. */
  setSampleData(sampleData: boolean): void {
    liveStore.setSampleData(sampleData);
    this.update();
    this.host.onChange();
  }

  /** Tries again with a relay secret or invite from the presenter. */
  useCredential(text: string): void {
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      return;
    }
    // Invites are an id and its signature, with a dot between; anything else is the relay's secret
    this.credential = /^[\w-]+\.[\w-]{22}$/.test(trimmed)
      ? { invite: trimmed }
      : { secret: trimmed };
    storeCredential(this.config, this.credential);
    this.socket.retry();
  }

  /** Whether another window went live in place of this one. */
  get isReplaced(): boolean {
    return this.status === "refused" && this.error?.code === "replaced";
  }

  /** Goes live in this window again, in place of the one that replaced it. */
  takeOver(): void {
    if (this.isReplaced) {
      this.socket.retry();
    }
  }

  /** Asks the Vite plugin to start or stop a tunnel, so phones on any network can join. */
  setTunnel(on: boolean): void {
    void (on ? this.startTunnel() : this.stopTunnel());
  }

  private async startTunnel(): Promise<void> {
    const { tunnelPath } = this.config;
    if (tunnelPath === null || this.tunnelStatus === "starting" || this.tunnelStatus === "on") {
      return;
    }
    this.tunnelStatus = "starting";
    this.host.onChange();
    try {
      const response = await fetch(tunnelPath, { method: "POST" });
      const result = (await response.json()) as { url?: string; error?: string };
      if (!response.ok || result.url === undefined) {
        throw new Error(result.error ?? "The tunnel didn't start.");
      }
      this.tunnelStatus = "on";
      this.tunnelUrl = result.url;
    } catch (error) {
      console.error("Live: couldn't start a tunnel:", error);
      this.tunnelStatus = "failed";
    }
    this.host.onChange();
  }

  private async stopTunnel(): Promise<void> {
    const { tunnelPath } = this.config;
    if (tunnelPath === null || this.tunnelStatus === "off" || this.tunnelStatus === "stopping") {
      return;
    }
    this.tunnelStatus = "stopping";
    this.host.onChange();
    try {
      await fetch(tunnelPath, { method: "DELETE" });
    } catch (error) {
      console.error("Live: couldn't close the tunnel:", error);
    }
    this.tunnelStatus = "off";
    this.host.onChange();
  }

  /** Sends remotes new pictures of the current and next builds, soon. */
  updatePreview(): void {
    this.schedulePreview();
  }

  /** Tells the relay what's showing, after a build settles or inputs change. */
  update(): void {
    const position = this.host.position();
    this.forgetSlideOverrides(position);
    if (!this.socket.isConnected) {
      return;
    }

    this.publish(CHANNELS.state, "all", position, true);

    const remoteInputs = this.getRemoteInputs(position);
    const audience: AudienceState = {
      ...this.getAudience(),
      inputs: getOpenInputs(remoteInputs),
    };
    const audienceText = JSON.stringify(audience);
    if (audienceText !== this.lastAudience) {
      this.lastAudience = audienceText;
      this.send({ type: "audience", audience });
    }

    const remote = this.getRemoteChannel(position, remoteInputs);
    const remoteText = JSON.stringify(remote);
    if (remoteText !== this.lastRemote) {
      this.lastRemote = remoteText;
      this.publish(CHANNELS.remote, "remotes", remote, true);
    }
    this.schedulePreview(true);
  }

  /**
   * Opening or closing a slide's input on the remote lasts until the slide changes, which can
   * happen while disconnected.
   */
  private forgetSlideOverrides(position: BuildPosition): void {
    if (this.overrideSlide === position.slide) {
      return;
    }
    for (const id of Array.from(this.overrides.keys())) {
      if (!this.config.inputs.some((input) => input.id === id)) {
        this.overrides.delete(id);
      }
    }
    this.overrideSlide = position.slide;
    this.storeOverrides();
  }

  /** Keeps the overrides through reloads of this tab. */
  private storeOverrides(): void {
    const stored: StoredOverrides = {
      slide: this.overrideSlide,
      inputs: Array.from(this.overrides),
    };
    writeStorage(storageKey(this.config, "overrides"), JSON.stringify(stored), true);
  }

  private getAudience(): AudienceState {
    return { title: this.host.presentation.title || null, names: this.config.names, inputs: [] };
  }

  /** What remotes show for a build. */
  getRemoteChannel(
    position: BuildPosition,
    inputs: readonly RemoteInput[] = this.getRemoteInputs(position),
  ): RemoteChannel {
    const slide = this.host.presentation.slides[position.slide];
    return {
      ...position,
      next: this.host.next(position),
      notes: slide === undefined ? null : getSpeakerNotes(slide, position.build),
      inputs,
      sampleData: liveStore.isSampleData,
      audienceUrl: this.getAudienceUrl(),
      joinScreen: this.host.isJoinScreenShown(),
      blank: this.host.isBlank(),
    };
  }

  /** Follows a command from a phone remote or the navigator. */
  handleCommand(command: CommandChannel): void {
    if (typeof command !== "object" || command === null) {
      return;
    }
    switch (command.action) {
      case "input":
        if (typeof command.id === "string" && typeof command.open === "boolean") {
          this.forgetSlideOverrides(this.host.position());
          this.overrides.set(command.id, command.open);
          this.storeOverrides();
          this.update();
          this.host.onChange();
        }
        return;
      case "sample-data":
        if (typeof command.on === "boolean") {
          this.setSampleData(command.on);
        }
        return;
      default:
        runDeckCommand(this.host, command);
    }
  }

  /** Sends the relay a message, like a navigator's review of a response. */
  sendToRelay(message: ClientMessage): void {
    this.send(message);
  }

  /** Whether reactions to an input float over the slides. */
  private shouldShowReaction(inputId: string): boolean {
    const position = this.host.position();
    const input =
      this.config.inputs.find((candidate) => candidate.id === inputId) ??
      this.host.inputsAt(position).find((candidate) => candidate.id === inputId);
    return input?.overlay ?? false;
  }

  /**
   * Returns the inputs on the current build and for the whole talk, and whether each is open. An
   * input can be both, and then the slide decides only if it says whether the input is open.
   */
  private getRemoteInputs(position: BuildPosition): RemoteInput[] {
    const talkInputs = new Map(this.config.inputs.map((input) => [input.id, input]));
    const slideInputs = new Map(this.host.inputsAt(position).map((input) => [input.id, input]));
    return Array.from(new Map([...slideInputs, ...talkInputs]).keys(), (id) => {
      const slideInput = slideInputs.get(id);
      const talkInput = talkInputs.get(id);
      const isOpen =
        this.overrides.get(id) ??
        slideInput?.open ??
        (talkInput === undefined ? false : (talkInput.open ?? true));
      return {
        spec: (slideInput ?? talkInput!).spec,
        open: isOpen,
        scope: talkInput === undefined ? "slide" : "talk",
      };
    });
  }

  private handleMessage(message: ServerMessage): void {
    switch (message.type) {
      case "hello":
        this.handleHello(message);
        return;
      case "address":
        this.publicUrl = message.publicUrl;
        if (this.tunnelStatus === "on" && this.publicUrl !== this.tunnelUrl) {
          this.tunnelStatus = "failed";
        }
        liveStore.setAudienceUrl(this.getAudienceUrl());
        this.update();
        this.host.onChange();
        return;
      case "log":
        if (this.restoring !== null && message.reset) {
          this.restoring = this.restoring === "joining" ? "sent" : null;
          if (this.restoring !== null) {
            return;
          }
          this.epoch = this.relayEpoch;
        }
        liveStore.addEntries(message.entries, message.reset);
        this.host.onRelayMessage(message);
        return;
      case "presence": {
        const hadRemotes = this.presence.remotes > 0;
        this.presence = message.presence;
        liveStore.setViewers(message.presence.viewers);
        if (!hadRemotes && message.presence.remotes > 0) {
          this.schedulePreview(true);
        }
        this.host.onRelayMessage(message);
        this.host.onChange();
        return;
      }
      case "reaction-totals":
        if (this.restoring === null) {
          liveStore.setReactionTotals(message.totals);
          this.host.onRelayMessage(message);
        }
        return;
      case "reaction":
        liveStore.addReaction(message.reaction);
        if (this.shouldShowReaction(message.reaction.input)) {
          this.host.showReaction(message.reaction.emoji);
        }
        this.host.onRelayMessage(message);
        return;
      case "error":
        if (message.about?.type === "restore") {
          this.restoring = null;
          this.epoch = this.relayEpoch;
        }
        console.warn(`Live: ${message.message}`);
        return;
      case "message":
        if (message.channel === CHANNELS.command) {
          if (!this.isLate(message.data)) {
            this.handleCommand(message.data as CommandChannel);
          }
        } else if (message.channel === CHANNELS.pointer) {
          this.host.showPointer(sanitizePointer(message.data));
        }
        return;
      default:
        return;
    }
  }

  /**
   * Whether a remote's command took much longer to arrive than its others have, like when its
   * Wi-Fi stalled, by which time whoever sent it has stopped expecting it. The remote's clock
   * needn't agree with this one, since only the difference from its quickest command counts.
   */
  private isLate(data: unknown): boolean {
    const { sent, from } = (data ?? {}) as { sent?: unknown; from?: unknown };
    if (typeof sent !== "number" || typeof from !== "string") {
      return false;
    }
    if (this.shortestGaps.size > MAX_REMOTE_GAPS) {
      this.shortestGaps.clear();
    }
    const now = Date.now();
    const gap = now - sent;
    const gaps = this.shortestGaps.get(from) ?? { shortest: gap, late: null };
    this.shortestGaps.set(from, gaps);
    gaps.shortest = Math.min(gap, gaps.shortest);
    if (gap - gaps.shortest <= LATE_COMMAND) {
      gaps.late = null;
      return false;
    }
    // Commands that a stall held back arrive together, or after a different wait each. Ones that
    // arrive as far apart as they were sent are late by the same amount, which means a clock was
    // set, so they're measured afresh, rather than the remote doing nothing from then on.
    const { late } = gaps;
    gaps.late = { arrived: now, sent };
    if (
      late !== null &&
      now - late.arrived >= APART &&
      Math.abs(now - late.arrived - (sent - late.sent)) < SAME_DELAY
    ) {
      gaps.shortest = gap;
      gaps.late = null;
      return false;
    }
    return true;
  }

  private handleRefusal(error: LiveSocketError | null): void {
    if (error?.code !== "not-allowed" && error?.code !== "room-deleted") {
      return;
    }
    // The key may be out of date, like after the relay's secret changed
    this.key = null;
    writeStorage(storageKey(this.config, "key"), null);
    if (error.code === "room-deleted") {
      // Going live again starts over, rather than giving back what was deleted
      this.epoch = null;
      liveStore.addEntries([], true);
      liveStore.setReactionTotals({});
    }
  }

  private handleHello(hello: HelloMessage): void {
    if (hello.key !== undefined) {
      this.key = hello.key;
      writeStorage(storageKey(this.config, "key"), hello.key);
    }
    this.publicUrl = hello.publicUrl;

    // The relay lost the room, like after a restart, so give it back the responses so far
    this.restoring = null;
    this.relayEpoch = hello.epoch;
    if (this.epoch !== null && this.epoch !== hello.epoch) {
      this.restore(hello.limits.controlMessageBytes);
    }
    // If the connection drops partway through, everything is given back again after reconnecting
    if (this.restoring === null) {
      this.epoch = hello.epoch;
    }

    liveStore.setAudienceUrl(this.getAudienceUrl());
    this.lastAudience = "";
    this.lastRemote = "";
    this.publishDeck();
    this.update();
    this.host.onChange();
  }

  /** Gives the relay the responses and reactions so far, in parts that it accepts. */
  private restore(maxBytes: number): void {
    const { entries } = liveStore;
    const reactions = liveStore.getReactionTotals();
    if (entries.length === 0 && Object.keys(reactions).length === 0) {
      return;
    }
    this.restoring = "joining";
    const parts = splitEntries(entries, maxBytes / 2);
    parts.forEach((part, index) => {
      const done = index === parts.length - 1;
      this.send({ type: "restore", entries: part, done, ...(done && { reactions }) });
    });
  }

  private publishDeck(): void {
    this.publish(CHANNELS.deck, "remotes", getDeckChannel(this.host.presentation), true);
  }

  /** Sends images of the current and next builds to remotes, soon. */
  private schedulePreview(isPositionChange: boolean = false): void {
    if (this.presence.remotes === 0 || !this.socket.isConnected) {
      return;
    }
    if (this.previewTimer !== null) {
      if (!isPositionChange) {
        return;
      }
      clearTimeout(this.previewTimer);
    }
    // Live values can change often, so their previews are sent once they've finished changing, at
    // most every few seconds
    const delay = isPositionChange
      ? PREVIEW_DELAY
      : Math.max(LIVE_CHANGE_DURATION, this.lastPreview + PREVIEW_REFRESH - Date.now());
    this.previewTimer = setTimeout(() => {
      this.previewTimer = null;
      this.lastPreview = Date.now();
      const position = this.host.position();
      const next = this.host.next(position);
      const preview: PreviewChannel = {
        ...position,
        current: this.host.renderImage(position, PREVIEW_WIDTH),
        next: next === null ? null : this.host.renderImage(next, PREVIEW_WIDTH),
      };
      this.publish(CHANNELS.preview, "remotes", preview, true);
      if (isLiveChangeRunning() || this.host.variables.isChanging) {
        this.schedulePreview();
      }
    }, delay);
  }

  private getPageUrl(path: string): string {
    return getPageUrl(this.publicUrl ?? this.config.url, path);
  }

  private getAudienceUrl(): string | null {
    return this.isLive ? this.getPageUrl(RELAY_PATHS.audience(this.config.room)) : null;
  }

  private publish(channel: string, to: LiveAudience, data: unknown, keep: boolean): void {
    this.send({ type: "publish", channel, to, data, keep });
  }

  private send(message: ClientMessage): void {
    this.socket.send(message);
  }
}

/** Returns the inputs to open on phones, up to as many as a relay takes. */
function getOpenInputs(inputs: readonly RemoteInput[]): AudienceState["inputs"] {
  const open = inputs.filter((input) => input.open).map((input) => input.spec);
  if (open.length > INPUT_LIMITS.openInputs) {
    warnOnce(
      `Live: ${open.length} inputs are open at once, and the most is ${INPUT_LIMITS.openInputs}, so the audience doesn't see the rest.`,
    );
  }
  return open.slice(0, INPUT_LIMITS.openInputs);
}

/** Splits a log into parts of up to about `maxBytes` each, with at least one part. */
function splitEntries(entries: readonly LogEntry[], maxBytes: number): LogEntry[][] {
  const encoder = new TextEncoder();
  const parts: LogEntry[][] = [[]];
  let bytes = 0;
  for (const entry of entries) {
    const entryBytes = encoder.encode(JSON.stringify(entry)).length + 1;
    if (bytes + entryBytes > maxBytes && bytes > 0) {
      parts.push([]);
      bytes = 0;
    }
    parts.at(-1)!.push(entry);
    bytes += entryBytes;
  }
  return parts;
}

function sanitizePointer(data: unknown): PointerChannel {
  if (typeof data !== "object" || data === null) {
    return null;
  }
  const { x, y } = data as { x?: unknown; y?: unknown };
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    !Number.isFinite(x) ||
    !Number.isFinite(y)
  ) {
    return null;
  }
  return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
}

// What the presenter's browser remembers: the room's key and whether it's live, by relay and room,
// and the relay's credential, by relay. Whether it's live lasts only as long as the tab.

function storageKey(config: ResolvedLiveConfig, kind: "key" | "enabled" | "overrides"): string {
  return `presenter.live.${kind}:${config.url}|${config.room}`;
}

function credentialKey(config: ResolvedLiveConfig): string {
  return `presenter.live.credential:${config.url}`;
}

function loadStoredCredential(config: ResolvedLiveConfig): LiveCredential | null {
  try {
    return JSON.parse(readStorage(credentialKey(config)) ?? "null") as LiveCredential | null;
  } catch {
    return null;
  }
}

function storeCredential(config: ResolvedLiveConfig, credential: LiveCredential): void {
  writeStorage(credentialKey(config), JSON.stringify(credential));
}

/** Whether the talk is live in this tab: what the Live switch last chose, or `startEnabled`. */
function loadIsLive(config: ResolvedLiveConfig): boolean {
  const stored = readStorage(storageKey(config, "enabled"), true);
  return stored === null ? config.startEnabled : stored === "true";
}

/** Inputs opened or closed by hand, and the slide that was showing then. */
interface StoredOverrides {
  readonly slide: number | null;
  readonly inputs: readonly (readonly [string, boolean])[];
}

function loadOverrides(config: ResolvedLiveConfig): StoredOverrides {
  try {
    const stored = JSON.parse(
      readStorage(storageKey(config, "overrides"), true) ?? "null",
    ) as StoredOverrides | null;
    if (stored !== null && Array.isArray(stored.inputs)) {
      return stored;
    }
  } catch {
    // Starts without any, as below
  }
  return { slide: null, inputs: [] };
}

function storeIsLive(config: ResolvedLiveConfig, live: boolean): void {
  writeStorage(storageKey(config, "enabled"), String(live), true);
}

// Storage can be unavailable, like in some private windows
function readStorage(key: string, isSession: boolean = false): string | null {
  try {
    return (isSession ? sessionStorage : localStorage).getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null, isSession: boolean = false): void {
  try {
    const storage = isSession ? sessionStorage : localStorage;
    if (value === null) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, value);
    }
  } catch {
    // Ignored, as above
  }
}
