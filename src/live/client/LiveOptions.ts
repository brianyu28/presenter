import { Color } from "../../types/Color";
import { Slide } from "../../types/Slide";
import { LiveInput } from "../inputs/LiveInput";
import { LiveCredential, LiveNames, toRoomName } from "../protocol/messages";

/**
 * How a presentation goes live, as given to `BrowserCanvasRenderer`'s `live` option. `true` is the
 * same as `{}`: live, on the relay that's set up for it.
 */
export interface LiveOptions {
  /**
   * The relay's address, like `"https://live.example.com"`. Without one, the presentation
   * uses `PRESENTER_LIVE_URL` if it's set, or else, while served with the `presenter/vite` plugin,
   * a relay on this computer. The secret or invite in the environment is only used with the relay
   * at `PRESENTER_LIVE_URL`.
   */
  readonly url?: string;
  /**
   * The room's name, which is part of the audience page's address. Defaults to the
   * presentation's title, like `spring-talk` for "Spring Talk", or `presentation` if it has none.
   */
  readonly room?: string;
  /** Inputs that are open for the whole presentation, like `Questions` and `Reactions`. */
  readonly inputs?: readonly LiveInput[];
  /** Whether to ask the audience for their names. Answers are anonymous by default. */
  readonly names?: LiveNames;
  /**
   * The relay's secret or an invite. It's better not to put a secret in a presentation's code:
   * the Vite plugin passes one from `PRESENTER_RELAY_SECRET` or `PRESENTER_RELAY_INVITE` while
   * developing, and the navigator asks for one otherwise.
   */
  readonly credential?: LiveCredential;
  /**
   * Shows inputs' sample data instead of the audience's responses, like while rehearsing. A phone
   * remote can switch back to real responses during the presentation.
   */
  readonly sampleData?: boolean;
  /**
   * Whether the presentation connects to its relay as soon as it opens. With `false`, it's set up
   * but stays offline until the navigator's Live switch turns it on. Defaults to `true`.
   */
  readonly startEnabled?: boolean;
  /**
   * The most responses the relay keeps for this presentation, counting question votes and
   * moderation, up to the relay's own limit (50,000 on Presenter.js's relays). Clearing responses
   * makes room for more. Defaults to 10,000.
   */
  readonly maxResponses?: number;
  /** What pressing Q shows: a QR code to join, over the slides. */
  readonly joinScreen?: JoinScreenOptions;
}

/**
 * How the join screen looks. Or give `slide` to show one of the presentation's own slides instead,
 * like one with a `LiveQRCode` and `liveAudienceUrl` on it.
 */
export interface JoinScreenOptions {
  /** The heading beside the code. Defaults to "Join audience". */
  readonly title?: string;
  readonly backgroundColor?: Color;
  readonly titleColor?: Color;
  readonly urlColor?: Color;
  /** A CSS font family, like `"Inter, sans-serif"`. */
  readonly fontFamily?: string;
  /** One of the presentation's slides to go to instead. Pressing Q again goes back. */
  readonly slide?: Slide;
}

/** What the `presenter/vite` plugin tells the page. */
export interface InjectedLiveConfig {
  /** A hosted relay's address, in built presentations. */
  readonly url?: string;
  /** While developing: where to ask the plugin for a relay, which it gives only to this computer. */
  readonly connectPath?: string;
}

/** A presentation's live setup, after combining its options with what the Vite plugin provides. */
export interface ResolvedLiveConfig {
  readonly url: string;
  readonly room: string;
  readonly inputs: readonly LiveInput[];
  readonly names: LiveNames;
  readonly sampleData: boolean;
  readonly startEnabled: boolean;
  readonly maxResponses: number | null;
  readonly credential: LiveCredential | null;
  /** Whether the credential came from the dev server, so the presenter needn't type one. */
  readonly hasProvidedCredential: boolean;
  readonly tunnelPath: string | null;
  /** Whether the dev server has a tunnel open or opening already. */
  readonly tunnel: boolean;
}

/** What the `presenter/vite` plugin answers when a presentation asks it for a relay. */
export interface LiveConnection {
  readonly url: string;
  /** The relay's secret or an invite, when the plugin has one for this relay. */
  readonly credential: LiveCredential | null;
  /** Where to ask the plugin to start or stop a tunnel, for a relay on this computer. */
  readonly tunnelPath: string | null;
  /** Whether a tunnel is open or opening, like when the plugin opens one by itself. */
  readonly tunnel: boolean;
}

export const INJECTED_LIVE_CONFIG_KEY = "__PRESENTER_LIVE__";

/**
 * Returns how a presentation goes live, or `null` if it isn't live or has no relay. While
 * developing, this asks the Vite plugin for a relay, which starts one if the presentation doesn't
 * name its own.
 */
export async function resolveLiveConfig(
  live: LiveOptions | boolean | undefined,
  title: string,
): Promise<ResolvedLiveConfig | null> {
  if (live === undefined || live === false) {
    return null;
  }
  const options: LiveOptions = live === true ? {} : live;
  const injected = (globalThis as Record<string, unknown>)[INJECTED_LIVE_CONFIG_KEY] as
    InjectedLiveConfig | undefined;

  let url = options.url ?? injected?.url ?? null;
  let provided: LiveCredential | null = null;
  let tunnelPath: string | null = null;
  let tunnel = false;
  if (injected?.connectPath !== undefined) {
    const query = options.url === undefined ? "" : `?url=${encodeURIComponent(options.url)}`;
    try {
      const response = await fetch(`${injected.connectPath}${query}`);
      const result = (await response.json()) as Partial<LiveConnection> & { error?: string };
      if (!response.ok || result.url === undefined) {
        console.warn(`Live: ${result.error ?? "the dev server didn't give a relay."}`);
        return null;
      }
      url = result.url;
      provided = result.credential ?? null;
      tunnelPath = result.tunnelPath ?? null;
      tunnel = result.tunnel === true;
    } catch (error) {
      console.warn("Live: couldn't ask the dev server for a relay:", error);
    }
  }
  if (url === null) {
    console.warn(
      "Live: this presentation is live, but there's no relay to connect to. Give `live` a `url`, set PRESENTER_LIVE_URL, or serve it with the `presenter/vite` plugin.",
    );
    return null;
  }
  return {
    url,
    room: options.room ?? toRoomName(title),
    inputs: options.inputs ?? [],
    names: options.names ?? "off",
    sampleData: options.sampleData ?? false,
    startEnabled: options.startEnabled ?? true,
    maxResponses: options.maxResponses ?? null,
    credential: options.credential ?? provided,
    hasProvidedCredential: options.credential === undefined && provided !== null,
    tunnelPath,
    tunnel,
  };
}
