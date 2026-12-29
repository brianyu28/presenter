import { createAudiencePanel } from "../../controller/audiencePanel";
import { createClock } from "../../controller/clock";
import { ControllerState } from "../../controller/ControllerState";
import controlStyles from "../../controller/controls.css?inline";
import { createNotes } from "../../controller/notes";
import { blankBanner, fullBanner, sampleDataBanner } from "../../controller/widgets";
import type { LiveSessionStatus } from "../../live/client/LiveSession";
import { BuildPosition } from "../../live/protocol/channels";
import { ServerMessage } from "../../live/protocol/messages";
import { liveStore } from "../../live/values/liveStore";
import { Presentation } from "../../types/Presentation";
import { ShortcutState } from "../../types/ShortcutState";
import baseStyles from "../../ui/base.css?inline";
import { Child, h, icon, load, save } from "../../ui/dom";
import { update } from "../../ui/update";
import { hasModifierKey } from "../../utils/dom/hasModifierKey";
import { isInteractiveElement } from "../../utils/dom/isInteractiveElement";
import { setupKeyEventListeners } from "../../utils/presentation/setupKeyEventListeners";
import type { VariableSession } from "../../variables/VariableSession";
import {
  getDeckUrl,
  getNavigatorChannelName,
  getOpenerDeckId,
  NAVIGATOR_BOUNDS_KEY,
  SessionAction,
} from "../link";
import { DeckLink } from "./DeckLink";
import { createDivider } from "./divider";
import { createLivePopover } from "./livePopover";
import navigatorStyles from "./navigator.css?inline";
import { createPreviews, Layout } from "./previews";
import { createSlideStrip } from "./slideStrip";
import { createVariablesPanel } from "./variablesPanel";

/** What the navigator needs from the renderer on its page. */
export interface NavigatorHost {
  readonly presentation: Presentation;
  readonly shortcutState: ShortcutState;
  /** The values that variables were set to by hand, which follow the deck's. */
  readonly variables: VariableSession;
  /** Draws a build into a canvas at the size it's shown, or the end of the deck for `null`. */
  draw(canvas: HTMLCanvasElement, position: BuildPosition | null): void;
}

export interface NavigatorView {
  /** The build that the deck is showing. */
  readonly position: BuildPosition;
  /** Draws the slides again, like after live values or late images change them. */
  redraw(): void;
  destroy(): void;
}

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

  const state = new ControllerState((message) => link.send({ kind: "client", message }));
  const sessionAction = (action: SessionAction) => link.send({ kind: "action", action });
  let session: LiveSessionStatus | null = null;

  const setSession = (next: LiveSessionStatus | null) => {
    session = next;
    if (session !== null) {
      liveStore.setSampleData(session.sampleData);
      liveStore.setAudienceUrl(session.audienceUrl);
    }
    state.setRelayConnected(session?.status === "connected");
    drawSession();
  };

  /** Keeps this page's live values in step with the deck's, for the previews. */
  function followLiveData(message: ServerMessage): void {
    if (message.type === "log") {
      liveStore.addEntries(message.entries, message.reset);
    } else if (message.type === "reaction") {
      liveStore.addReaction(message.reaction);
    } else if (message.type === "reaction-totals") {
      liveStore.setReactionTotals(message.totals);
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
  const tool = (name: "slides" | "sliders" | "chart", label: string, ...extra: Child[]) =>
    h(
      "button",
      { class: "tool", type: "button", "aria-pressed": "false" },
      icon(name),
      h("span", null, label),
      extra,
    );
  const slidesToggle = tool("slides", "Slides");
  slidesToggle.title = "All slides";
  const variablesToggle = tool("sliders", "Variables");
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
      variablesToggle,
      audienceToggle,
      live.chip,
    ),
  );
  const banners = h("div", { class: "banners" });

  // The stage: previews above notes, with a divider between them. Dragging it to the bottom hides
  // the notes, and dragging it back up shows them again.

  const previews = createPreviews(host, state, () => state.command({ action: "next" }));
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

  // Controls for the presentation's variables, if any have names

  const variables = createVariablesPanel(host, (request) => link.send(request));
  const variablesKey = settingKey(`variables:${deckKey}`);
  const setVariablesOpen = (isOpen: boolean) => {
    if (variables !== null) {
      variables.element.hidden = !isOpen;
    }
    variablesToggle.setAttribute("aria-pressed", String(isOpen));
    save(variablesKey, isOpen ? "open" : "closed");
  };
  variablesToggle.hidden = variables === null;
  variablesToggle.addEventListener(
    "click",
    () => setVariablesOpen(variables?.element.hidden === true),
    { signal },
  );
  cleanups.push(() => variables?.destroy());

  const root = h(
    "div",
    { class: "navigator" },
    top,
    banners,
    body,
    variables?.element,
    strip.element,
    live.element,
  );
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
    update(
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
                onclick: () => window.open(getDeckUrl(), "_blank"),
              },
              icon("open"),
              "Open the presentation",
            ),
          )
        : blankBanner(state),
      session !== null && state.remote?.sampleData ? sampleDataBanner(state) : null,
      session !== null ? fullBanner(state) : null,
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
          variables?.update();
          drawBanners();
          strip.update();
          notes.set(state.remote?.notes ?? null);
          return;
        case "connection":
        case "presence":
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
      onRenderSlide: (slide, build, returning) => {
        const at = state.position ?? { slide: 0, build: 0 };
        host.shortcutState.previousPosition = { slideIndex: at.slide, buildIndex: at.build };
        state.command({ action: "goto", slide: slide ?? at.slide, build, returning });
      },
      onShowNavigator: () => window.close(),
      onToggleBlank: () => state.command({ action: "blank", on: state.remote?.blank !== true }),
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

  window.addEventListener(
    "keyup",
    (event) => {
      if (
        event.key.toLowerCase() === "r" &&
        !hasModifierKey(event) &&
        !isInteractiveElement(event.target) &&
        host.shortcutState.textCommand === null
      ) {
        link.send({ kind: "reset-variables" });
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
  if (load(variablesKey) === "open") {
    setVariablesOpen(true);
  }

  const link = new DeckLink(
    typeof BroadcastChannel === "undefined"
      ? null
      : new BroadcastChannel(getNavigatorChannelName(presentation)),
    getOpenerDeckId(),
    {
      onOpen: (isNew) => {
        if (isNew) {
          liveStore.addEntries([], true);
          liveStore.setReactionTotals({});
        }
        state.setConnection("connected", null);
        state.reset();
      },
      onClosed: () => state.setConnection("closed"),
      onMessage: (message) => {
        if (message.kind === "session") {
          setSession(message.session);
        } else if (message.kind === "variables") {
          host.variables.receive(message.values);
        } else {
          followLiveData(message.message);
          state.receive(message.message);
        }
      },
    },
  );
  cleanups.push(() => link.close());

  return {
    get position() {
      return state.position ?? { slide: 0, build: 0 };
    },
    redraw: () => {
      previews.draw();
      variables?.update();
      strip.redraw();
    },
    destroy: () => {
      abort.abort();
      cleanups.forEach((cleanup) => cleanup());
      if (boundsTimer !== null) {
        clearTimeout(boundsTimer);
      }
      root.remove();
      style.remove();
    },
  };
}
