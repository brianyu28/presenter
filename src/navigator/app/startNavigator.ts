import type { LiveSessionStatus } from "../../live/client/LiveSession";
import baseStyles from "../../live/pages/shared/base.css?inline";
import { Child, h, icon, load, replace, save } from "../../live/pages/shared/dom";
import { BuildPosition } from "../../live/protocol/channels";
import { ServerMessage } from "../../live/protocol/messages";
import { liveStore } from "../../live/values/liveStore";
import { Presentation } from "../../types/Presentation";
import { ShortcutState } from "../../types/ShortcutState";
import { setupKeyEventListeners } from "../../utils/presentation/setupKeyEventListeners";
import {
  DeckMessage,
  getDeckUrl,
  getNavigatorChannelName,
  NAVIGATOR_BOUNDS_KEY,
  NavigatorMessage,
  SessionAction,
} from "../link";
import { createAudiencePanel } from "../shared/audiencePanel";
import { createClock } from "../shared/clock";
import { ControllerState } from "../shared/ControllerState";
import controlStyles from "../shared/controls.css?inline";
import { createNotes } from "../shared/notes";
import { sampleDataBanner } from "../shared/widgets";
import { createDivider } from "./divider";
import { createLivePopover } from "./livePopover";
import navigatorStyles from "./navigator.css?inline";
import { createPreviews, Layout } from "./previews";
import { createSlideStrip } from "./slideStrip";

/** What the navigator needs from the renderer on its page. */
export interface NavigatorHost {
  readonly presentation: Presentation;
  readonly shortcutState: ShortcutState;
  /** Draws a build into a canvas at the size it's shown, or the end of the deck for `null`. */
  draw(canvas: HTMLCanvasElement, position: BuildPosition | null): void;
}

export interface NavigatorView {
  /** Draws the previews again, like after live values or late images change them. */
  redraw(): void;
  destroy(): void;
}

/** How long to wait for the deck to answer before saying that it isn't open, in milliseconds. */
const DECK_TIMEOUT = 1500;
/** The share of the stage that previews take, between the notes' smallest and largest. */
const MIN_SPLIT = 0.2;
const MAX_SPLIT = 0.85;
/** Dragging the previews' edge past this share of the stage hides the notes. */
const HIDE_NOTES_SPLIT = 0.93;
const MIN_AUDIENCE_WIDTH = 260;
/** Dragging the audience panel narrower than this hides it. */
const HIDE_AUDIENCE_WIDTH = 160;
/** The narrowest the previews and notes get when the audience panel grows. */
const MIN_STAGE_WIDTH = 360;

const settingKey = (name: string) => `presenter.navigator.${name}`;

/**
 * Shows the navigator: the deck's current and next builds, its notes, the time, a strip of every
 * slide and, for live talks, the audience's responses. It controls the deck from another window
 * or tab, like a phone remote does through the relay.
 */
export function startNavigator(host: NavigatorHost): NavigatorView {
  const { presentation } = host;
  const abort = new AbortController();
  const { signal } = abort;
  const deckKey = presentation.title;
  const cleanups: (() => void)[] = [];

  const style = h("style", null, baseStyles, controlStyles, navigatorStyles);
  document.head.appendChild(style);

  // Talking to the deck

  const channel =
    typeof BroadcastChannel === "undefined"
      ? null
      : new BroadcastChannel(getNavigatorChannelName(presentation));
  const post = (message: NavigatorMessage) => channel?.postMessage(message);
  const sessionAction = (action: SessionAction) => post({ kind: "action", action });
  const state = new ControllerState((message) => {
    if (!state.isConnected) {
      return false;
    }
    post({ kind: "client", message });
    return true;
  });
  let session: LiveSessionStatus | null = null;
  let deckTimer: ReturnType<typeof setTimeout> | null = null;

  const join = () => {
    post({ kind: "join" });
    if (deckTimer !== null) {
      clearTimeout(deckTimer);
    }
    deckTimer = setTimeout(() => {
      deckTimer = null;
      if (!state.isConnected) {
        state.setConnection("closed");
      }
    }, DECK_TIMEOUT);
  };

  channel?.addEventListener("message", (event) => {
    const message = event.data as DeckMessage;
    switch (message?.kind) {
      case "ready":
        join();
        return;
      case "welcome":
        state.setConnection("connected", null);
        state.reset();
        return;
      case "closed":
        state.setConnection("closed");
        return;
      case "server":
        followLiveData(message.message);
        state.receive(message.message);
        return;
      case "session":
        session = message.session;
        if (session !== null) {
          liveStore.setSampleData(session.sampleData);
          liveStore.setAudienceUrl(session.audienceUrl);
        }
        drawSession();
        return;
      default:
        return;
    }
  });

  /** Keeps this page's live values in step with the deck's, for the previews. */
  function followLiveData(message: ServerMessage): void {
    if (message.type === "log") {
      liveStore.addEntries(message.entries, message.reset);
    } else if (message.type === "reaction") {
      liveStore.addReaction(message.reaction);
    } else if (message.type === "presence") {
      liveStore.setViewers(message.presence.viewers);
    }
  }

  // The top bar

  const clock = createClock();
  cleanups.push(clock.destroy);
  const counter = h("span", { class: "counter" }, "–");
  const titleElement = h("span", { class: "slide-title" });

  const layoutKey = settingKey(`layout:${deckKey}`);
  const layouts: readonly [Layout, string][] = [
    ["both", "Current + next"],
    ["next", "Next only"],
  ];
  const layoutButtons = layouts.map(([value, label]) =>
    h("button", { type: "button", onclick: () => setLayout(value) }, label),
  );
  const tool = (name: "slides" | "chart", label: string, ...extra: Child[]) =>
    h(
      "button",
      { class: "tool", type: "button", "aria-pressed": "false" },
      icon(name),
      h("span", null, label),
      extra,
    );
  const slidesToggle = tool("slides", "Slides");
  slidesToggle.title = "All slides";
  const badge = h("span", { class: "badge", hidden: true });
  const audienceToggle = tool("chart", "Audience", badge);
  audienceToggle.hidden = true;
  const live = createLivePopover(state, sessionAction, signal);

  const top = h(
    "header",
    { class: "nav-top" },
    h("div", { class: "where" }, counter, titleElement),
    h("div", { class: "nav-time" }, clock.element),
    h(
      "div",
      { class: "nav-tools" },
      h("div", { class: "segmented", role: "group", "aria-label": "Layout" }, layoutButtons),
      slidesToggle,
      audienceToggle,
      live.chip,
    ),
  );
  const banners = h("div", { class: "banners" });

  // The stage: previews above notes, with a divider between them. Dragging it to the bottom hides
  // the notes, and dragging it back up shows them again.

  const previews = createPreviews(host, state);
  cleanups.push(previews.destroy);
  const notes = createNotes();
  const splitKey = settingKey(`split:${deckKey}`);
  let split = Number(load(splitKey)) || 0.6;
  const setSplit = (value: number) => {
    const hidesNotes = value > HIDE_NOTES_SPLIT;
    split = hidesNotes ? 1 : Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, value));
    stage.style.setProperty("--split", String(split));
    stage.dataset.notes = hidesNotes ? "hidden" : "shown";
    divider.setAttribute("aria-valuenow", String(Math.round(split * 100)));
    previews.fit();
  };
  const divider = createDivider(
    "horizontal",
    "Resize the slides and notes. Drag to the bottom to hide the notes.",
    signal,
    {
      move: (event) => {
        const rect = stage.getBoundingClientRect();
        setSplit((event.clientY - rect.top) / rect.height);
      },
      end: () => save(splitKey, String(split)),
      step: (direction) => setSplit(Math.min(MAX_SPLIT, split) + direction * 0.05),
    },
  );
  const stage = h("main", { class: "nav-stage" }, previews.element, divider, notes.element);

  // The audience, beside the stage. Dragging its edge resizes it, and dragging it most of the way
  // to the right hides it; its button brings it back at the width it had.

  const audience = createAudiencePanel(state, {
    onAwaiting: (awaiting) => {
      badge.hidden = awaiting === 0;
      badge.textContent = String(awaiting);
      audienceToggle.setAttribute(
        "aria-label",
        awaiting === 0 ? "Audience" : `Audience, ${awaiting} awaiting approval`,
      );
    },
  });
  cleanups.push(audience.destroy);
  const audienceAside = h(
    "aside",
    { class: "nav-audience", "aria-label": "Audience", hidden: true },
    audience.element,
  );
  const audienceKey = settingKey("audience");
  const audienceWidthKey = settingKey("audience-width");
  let audienceWidth = Number(load(audienceWidthKey)) || 360;
  /** The width before a drag, to come back to if the drag hides the panel. */
  let widthBeforeDrag = audienceWidth;
  const setAudienceWidth = (value: number) => {
    const max = Math.max(MIN_AUDIENCE_WIDTH, body.clientWidth - MIN_STAGE_WIDTH);
    audienceWidth = Math.round(Math.min(max, Math.max(MIN_AUDIENCE_WIDTH, value)));
    body.style.setProperty("--audience-width", `${audienceWidth}px`);
  };
  /** Shows or hides the audience panel, remembering the choice if the presenter made it. */
  const setAudienceOpen = (isOpen: boolean, remember: boolean = false) => {
    audienceAside.hidden = !isOpen;
    audienceDivider.hidden = !isOpen;
    audienceToggle.setAttribute("aria-pressed", String(isOpen));
    body.dataset.audience = String(isOpen);
    if (remember) {
      save(audienceKey, isOpen ? "open" : "closed");
    }
  };
  const audienceDivider = createDivider(
    "vertical",
    "Resize the audience panel. Drag to the right to hide it.",
    signal,
    {
      start: () => (widthBeforeDrag = audienceWidth),
      move: (event) => {
        const wanted = body.getBoundingClientRect().right - event.clientX;
        body.dataset.closing = String(wanted < HIDE_AUDIENCE_WIDTH);
        if (wanted >= HIDE_AUDIENCE_WIDTH) {
          setAudienceWidth(wanted);
        }
      },
      end: () => {
        if (body.dataset.closing === "true") {
          setAudienceWidth(widthBeforeDrag);
          setAudienceOpen(false, true);
        }
        delete body.dataset.closing;
        save(audienceWidthKey, String(audienceWidth));
      },
      step: (direction) => setAudienceWidth(audienceWidth - direction * 24),
    },
  );
  audienceDivider.hidden = true;
  const body = h("div", { class: "nav-body" }, stage, audienceDivider, audienceAside);
  setAudienceWidth(audienceWidth);
  audienceToggle.addEventListener(
    "click",
    () => setAudienceOpen(audienceAside.hidden !== false, true),
    {
      signal,
    },
  );

  // Every slide, under the stage

  const strip = createSlideStrip(host, state);
  cleanups.push(strip.destroy);
  const slidesKey = settingKey("slides");
  const setStripOpen = (isOpen: boolean) => {
    strip.setOpen(isOpen);
    slidesToggle.setAttribute("aria-pressed", String(isOpen));
    save(slidesKey, isOpen ? "open" : "closed");
  };
  slidesToggle.addEventListener("click", () => setStripOpen(!strip.isOpen), { signal });

  const root = h("div", { class: "navigator" }, top, banners, body, strip.element, live.element);
  document.body.appendChild(root);
  document.title = presentation.title ? `${presentation.title} · Navigator` : "Navigator";

  // Clicking a button shouldn't leave it focused, since keys that move the deck skip buttons
  root.addEventListener(
    "click",
    (event) => {
      if ((event as MouseEvent).detail > 0) {
        (event.target as HTMLElement | null)?.closest<HTMLElement>("button")?.blur();
      }
    },
    { signal },
  );

  function setLayout(value: Layout): void {
    save(layoutKey, value);
    layoutButtons.forEach((button, index) =>
      button.setAttribute("aria-pressed", String(layouts[index]![0] === value)),
    );
    previews.setLayout(value);
  }

  // Drawing

  function drawTop(): void {
    const { deck, position } = state;
    counter.textContent =
      position === null ? "–" : `${position.slide + 1} / ${presentation.slides.length}`;
    titleElement.textContent =
      position === null
        ? (deck?.title ?? presentation.title)
        : (presentation.slides[position.slide]?.title ?? "");
  }

  function drawBanners(): void {
    replace(
      banners,
      state.connection === "closed"
        ? h(
            "div",
            { class: "banner warning", role: "status" },
            h("p", null, "The presentation isn't open, so there's nothing to control."),
            h(
              "button",
              {
                class: "button small secondary",
                type: "button",
                onclick: () => {
                  window.open(getDeckUrl(), "_blank");
                  join();
                },
              },
              icon("open"),
              "Open the presentation",
            ),
          )
        : null,
      session !== null && state.remote?.sampleData ? sampleDataBanner(state) : null,
    );
  }

  function drawSession(): void {
    audienceToggle.hidden = session === null;
    if (session === null) {
      setAudienceOpen(false);
    } else if (audienceAside.hidden && load(audienceKey) !== "closed") {
      setAudienceOpen(true);
    }
    drawBanners();
    live.set(session);
  }

  cleanups.push(
    state.subscribe((change) => {
      switch (change) {
        case "deck":
          drawTop();
          return;
        case "position":
        case "remote":
          drawTop();
          previews.update();
          drawBanners();
          strip.update();
          notes.set(state.remote?.notes ?? null);
          return;
        case "connection":
          drawBanners();
          return;
        default:
          return;
      }
    }),
  );

  // Keys

  setupKeyEventListeners(
    presentation,
    root,
    host.shortcutState,
    {
      onNext: (skip) => state.command({ action: "next", skip }),
      onPrevious: (skip) => state.command({ action: "previous", skip }),
      onRenderSlide: (slide, build) => {
        const at = state.position ?? { slide: 0, build: 0 };
        host.shortcutState.previousPosition = { slideIndex: at.slide, buildIndex: at.build };
        state.command({ action: "goto", slide: slide ?? at.slide, build });
      },
      onShowNavigator: () => window.close(),
    },
    { keyEventTarget: window, signal },
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape") {
        return;
      }
      if (live.isOpen) {
        live.setOpen(false);
      } else if (strip.isOpen) {
        setStripOpen(false);
      }
    },
    { signal },
  );

  // Where the window is, for the deck to open it there next time

  let boundsTimer: ReturnType<typeof setTimeout> | null = null;
  const saveBounds = () => {
    save(
      NAVIGATOR_BOUNDS_KEY,
      JSON.stringify({
        left: window.screenX,
        top: window.screenY,
        width: window.outerWidth,
        height: window.outerHeight,
      }),
    );
  };
  window.addEventListener(
    "resize",
    () => {
      if (boundsTimer !== null) {
        clearTimeout(boundsTimer);
      }
      boundsTimer = setTimeout(saveBounds, 500);
    },
    { signal },
  );
  window.addEventListener("pagehide", saveBounds, { signal });

  setLayout(load(layoutKey) === "next" ? "next" : "both");
  setSplit(split);
  drawTop();
  previews.update();
  drawBanners();
  notes.set(null);
  if (load(slidesKey) === "open") {
    setStripOpen(true);
  }
  join();

  return {
    redraw: previews.draw,
    destroy: () => {
      abort.abort();
      cleanups.forEach((cleanup) => cleanup());
      if (deckTimer !== null) {
        clearTimeout(deckTimer);
      }
      if (boundsTimer !== null) {
        clearTimeout(boundsTimer);
      }
      channel?.close();
      root.remove();
      style.remove();
    },
  };
}
