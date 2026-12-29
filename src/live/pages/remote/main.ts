import "../../../ui/base.css";
import "../../../controller/controls.css";
import "./style.css";

import { createAudiencePanel } from "../../../controller/audiencePanel";
import { createClock } from "../../../controller/clock";
import { ControllerState, slideTitle } from "../../../controller/ControllerState";
import { createNotes } from "../../../controller/notes";
import { blankBanner, fullBanner, sampleDataBanner } from "../../../controller/widgets";
import { Child, h, icon, replace } from "../../../ui/dom";
import { openSheet } from "../../../ui/sheet";
import { update } from "../../../ui/update";
import { isInteractiveElement } from "../../../utils/dom/isInteractiveElement";
import { LiveSocket } from "../../client/LiveSocket";
import {
  BuildPosition,
  CHANNELS,
  CHANNELS_VERSION,
  PointerChannel,
  PreviewChannel,
} from "../../protocol/channels";
import { LIVE_PROTOCOL_VERSION } from "../../protocol/messages";
import { createStatus, ENDED, getRelayLocation, notice } from "../relay";

const relay = getRelayLocation();
const key = new URLSearchParams(location.hash.slice(1)).get("key") ?? "";
const status = createStatus();

// What the presenter has told this remote, which the navigator also knows

const state = new ControllerState((message) => socket?.send(message) ?? false);
const clock = createClock();
const notes = createNotes();

// The page's layout

const counter = h("span", { class: "counter" }, "–");
const slideTitleElement = h("span", { class: "slide-title" });
const viewers = h(
  "span",
  { class: "viewers", title: "People in the audience" },
  icon("people"),
  h("span", null, "0"),
);
const banners = h("div", { class: "banners" });
const slidesTab = h(
  "button",
  { class: "tab", type: "button", role: "tab", "aria-selected": "true" },
  "Slides",
);
const badge = h("span", { class: "badge", hidden: true });
const audienceTab = h(
  "button",
  { class: "tab", type: "button", role: "tab", "aria-selected": "false" },
  "Audience",
  badge,
);
// On a narrow screen, tabs switch between the slides and the audience; on a wide one, like a
// tablet's, they're side by side, as in the navigator
const slidesPanel = h("section", {
  class: "panel slides-panel",
  role: "tabpanel",
  "aria-label": "Slides",
});
const audiencePanel = h("section", {
  class: "panel audience-panel",
  role: "tabpanel",
  "aria-label": "Audience",
});
const content = h("main", { class: "content" }, slidesPanel, audiencePanel);
const previousButton = h(
  "button",
  { class: "nav-button", type: "button", "aria-label": "Previous" },
  icon("left"),
  h("span", null, "Previous"),
);
const nextButton = h(
  "button",
  { class: "nav-button next", type: "button", "aria-label": "Next" },
  h("span", null, "Next"),
  icon("right"),
);
const listButton = h(
  "button",
  { class: "nav-button list", type: "button", "aria-label": "All slides" },
  icon("list"),
);
const controls = h(
  "nav",
  { class: "controls", "aria-label": "Slide controls" },
  previousButton,
  listButton,
  nextButton,
);

const top = h(
  "header",
  { class: "top" },
  h(
    "div",
    { class: "top-row" },
    h("div", { class: "where" }, counter, slideTitleElement),
    h("div", { class: "presence" }, clock.element, viewers, status.element),
  ),
  h("div", { class: "tabs", role: "tablist" }, slidesTab, audienceTab),
);
document.body.append(top, banners, content, controls);

const socket =
  relay && key
    ? new LiveSocket({
        url: relay.socketUrl,
        join: () => ({ type: "join", protocol: LIVE_PROTOCOL_VERSION, role: "remote", key }),
        onMessage: (message) => {
          if (message.type === "hello") {
            void requestWakeLock();
          }
          state.receive(message);
        },
        onStatus: (next, error) => {
          status.set(next);
          state.setConnection(
            next,
            next === "refused" || next === "waiting" ? (error ?? ENDED) : null,
          );
          renderAll();
        },
      })
    : null;

state.subscribe((change) => {
  switch (change) {
    case "position":
      drawTop();
      drawNav();
      return;
    case "deck":
    case "remote":
      drawTop();
      drawBanners();
      drawSlides();
      drawNav();
      return;
    case "preview":
      drawSlides();
      return;
    case "presence":
      drawTop();
      drawBanners();
      return;
    default:
      return;
  }
});

const command = (data: Parameters<ControllerState["command"]>[0]) => {
  const isSent = state.command(data);
  // Shows that it's reconnecting soon, if the command went nowhere
  socket?.check();
  return isSent;
};

// The top bar

function drawTop(): void {
  const { deck, position, presence } = state;
  const slides = deck?.slides ?? [];
  if (position === null) {
    counter.textContent = "–";
    slideTitleElement.textContent = deck?.title ?? "";
  } else {
    counter.textContent =
      slides.length > 0 ? `${position.slide + 1} / ${slides.length}` : String(position.slide + 1);
    slideTitleElement.textContent = slides[position.slide]?.title ?? deck?.title ?? "";
  }
  document.title = deck?.title ? `${deck.title} · Remote` : "Remote";
  viewers.lastElementChild!.textContent = String(presence?.viewers ?? 0);
  viewers.setAttribute("aria-label", `${presence?.viewers ?? 0} in the audience`);
}

// Banners

function drawBanners(): void {
  const children: Child[] = [blankBanner(state)];
  if (state.remote?.sampleData) {
    children.push(sampleDataBanner(state));
  }
  children.push(fullBanner(state));
  if (state.isConnected && state.presence !== null && !state.presence.presenter) {
    children.push(
      h(
        "div",
        { class: "banner warning", role: "status" },
        h("p", null, "The presenter's laptop isn't connected, so the slides won't follow along."),
      ),
    );
  }
  if (state.deck !== null && state.deck.version > CHANNELS_VERSION) {
    children.push(
      h(
        "p",
        { class: "outdated" },
        "This remote is older than the presentation. Update the relay to use everything in it.",
      ),
    );
  }
  update(banners, children);
}

// The Slides tab

const currentPreview = h("div", { class: "preview current" });
const pointerDot = h("div", { class: "pointer-dot", hidden: true });
const nextPreview = h("button", {
  class: "preview next",
  type: "button",
  "aria-label": "Go to the next build",
});
const nextText = h("div", { class: "next-text" });

replace(
  slidesPanel,
  h(
    "div",
    { class: "stage" },
    currentPreview,
    h("p", { class: "hint" }, "Swipe to change slides · Hold to point"),
  ),
  h("div", { class: "up-next" }, nextPreview, nextText),
  notes.element,
);

let drawnSignature = "";
let drawnPreview: PreviewChannel | null = null;
/** The build that the preview's second image is of. */
let previewedNext: BuildPosition | null = null;

function drawSlides(): void {
  const { deck, remote, preview } = state;
  const at = state.position;
  const next = remote ? remote.next : null;
  const currentTitle = at === null ? null : slideTitle(deck, at.slide);
  const nextTitle = next === null ? null : slideTitle(deck, next.slide);
  const slides = deck?.slides ?? [];

  // Images come a little after the deck moves, and until then they're of the last build and the one
  // after it, which is often the one that's showing now
  const isPreviewCurrent = isSameBuild(preview, at);
  if (preview !== drawnPreview) {
    previewedNext = null;
  }
  if (isPreviewCurrent && isSameBuild(remote, at)) {
    previewedNext = next;
  }
  const currentImage = isPreviewCurrent
    ? preview!.current
    : isSameBuild(previewedNext, at)
      ? preview!.next
      : null;
  const nextImage = isPreviewCurrent && next !== null ? preview!.next : null;

  const signature = JSON.stringify([at, currentTitle, nextTitle, next]);
  if (signature !== drawnSignature || preview !== drawnPreview) {
    drawnSignature = signature;
    drawnPreview = preview;
    fill(currentPreview, currentImage, currentTitle ?? "Waiting for the slides…", true);
    currentPreview.appendChild(pointerDot);
    fill(nextPreview, nextImage, next === null ? "End" : (nextTitle ?? ""), false);
    const builds = next === null ? 1 : (slides[next.slide]?.builds ?? 1);
    replace(
      nextText,
      h("p", { class: "eyebrow" }, "Next"),
      h(
        "p",
        { class: "next-title" },
        next === null
          ? "End of presentation"
          : next.slide === at?.slide
            ? "Next build on this slide"
            : nextTitle,
      ),
      next !== null &&
        h(
          "p",
          { class: "muted small" },
          builds > 1
            ? `Slide ${next.slide + 1}, build ${next.build + 1} of ${builds}`
            : `Slide ${next.slide + 1}`,
        ),
    );
  }
  notes.set(remote?.notes ?? null);
}

function isSameBuild(a: BuildPosition | null, b: BuildPosition | null): boolean {
  return a !== null && b !== null && a.slide === b.slide && a.build === b.build;
}

/** Shows a build's image in a preview, or its title if there's no image. */
function fill(
  element: HTMLElement,
  image: string | null,
  fallback: string,
  isCurrent: boolean,
): void {
  const isImage = image !== null && /^data:image\/|^blob:/.test(image);
  element.classList.toggle("text", !isImage);
  if (!isImage) {
    replace(element, h("span", { class: "preview-title" }, fallback));
    return;
  }
  // The same element shows each image, since a new one would be blank until its image loads
  let img = element.querySelector("img");
  if (img === null) {
    const added = h("img", { draggable: false });
    added.addEventListener("load", () => {
      if (added.naturalWidth > 0 && added.naturalHeight > 0) {
        element.style.aspectRatio = `${added.naturalWidth} / ${added.naturalHeight}`;
      }
    });
    replace(element, added);
    img = added;
  }
  img.alt = isCurrent ? `Current slide: ${fallback}` : `Next: ${fallback}`;
  if (img.src !== image) {
    img.src = image;
  }
}

function drawNav(): void {
  const at = state.position;
  previousButton.disabled = !state.isConnected || (at !== null && at.slide === 0 && at.build === 0);
  nextButton.disabled = !state.isConnected || (state.remote !== null && state.remote.next === null);
  nextPreview.disabled = nextButton.disabled || state.remote === null;
  listButton.disabled = (state.deck?.slides.length ?? 0) === 0;
}

nextPreview.addEventListener("click", () => command({ action: "next" }));
previousButton.addEventListener("click", () => command({ action: "previous" }));
nextButton.addEventListener("click", () => command({ action: "next" }));
listButton.addEventListener("click", showSlideList);

function showSlideList(): void {
  const slides = state.deck?.slides ?? [];
  const position = state.position;
  openSheet("Slides", (close) =>
    h(
      "ol",
      { class: "slide-list" },
      slides.map((slide, index) =>
        h(
          "li",
          null,
          h(
            "button",
            {
              class: index === position?.slide ? "slide-item sheet-focus" : "slide-item",
              type: "button",
              "aria-current": index === position?.slide ? "true" : null,
              onclick: () => {
                command({ action: "goto", slide: index, build: 0 });
                close();
              },
            },
            h("span", { class: "slide-number" }, String(index + 1)),
            h("span", { class: "slide-name" }, slide.title ?? `Slide ${index + 1}`),
            slide.builds > 1
              ? h("span", { class: "slide-builds" }, `${slide.builds} builds`)
              : null,
          ),
        ),
      ),
    ),
  );
  document.querySelector(".slide-item.sheet-focus")?.scrollIntoView({ block: "center" });
}

document.addEventListener("keydown", (event) => {
  if (
    (event.target as HTMLElement | null)?.closest("input, textarea, select") ||
    document.querySelector("[aria-modal=true]") !== null ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey
  ) {
    return;
  }
  // Space presses a focused button instead
  if (event.key === " " && isInteractiveElement(event.target)) {
    return;
  }
  if (["ArrowRight", "PageDown", " "].includes(event.key)) {
    event.preventDefault();
    command({ action: "next" });
  } else if (["ArrowLeft", "PageUp"].includes(event.key)) {
    event.preventDefault();
    command({ action: "previous" });
  }
});

// Swiping and pointing on the current slide. A quick drag swipes; holding still first points.

const HOLD_DELAY = 220;
const MOVE_SLOP = 10;
const POINTER_INTERVAL = 1000 / 30;
/** How often to send where a still finger points, since the deck hides a pointer it stops hearing of. */
const POINTER_REPEAT = 1000;

let gesture: {
  id: number;
  x: number;
  y: number;
  mode: "waiting" | "swipe" | "point";
  timer: ReturnType<typeof setTimeout>;
} | null = null;
let pointerRepeat: ReturnType<typeof setInterval> | null = null;
let lastPointerSent = 0;
let pointerTimer: ReturnType<typeof setTimeout> | null = null;
let pendingPointer: PointerChannel = null;

/** Where a pointer is on the current slide, from 0 to 1 each way. */
function slidePoint(event: PointerEvent): { x: number; y: number } {
  const rect = currentPreview.getBoundingClientRect();
  const fraction = (offset: number, size: number) =>
    Math.round(Math.min(1, Math.max(0, offset / size)) * 10000) / 10000;
  return {
    x: fraction(event.clientX - rect.left, rect.width),
    y: fraction(event.clientY - rect.top, rect.height),
  };
}

function point(at: PointerChannel): void {
  pendingPointer = at;
  if (at === null) {
    pointerDot.hidden = true;
    if (pointerRepeat !== null) {
      clearInterval(pointerRepeat);
      pointerRepeat = null;
    }
  } else {
    pointerRepeat ??= setInterval(
      () => state.publish(CHANNELS.pointer, pendingPointer),
      POINTER_REPEAT,
    );
    pointerDot.hidden = false;
    pointerDot.style.left = `${(at.x * 100).toFixed(2)}%`;
    pointerDot.style.top = `${(at.y * 100).toFixed(2)}%`;
  }
  const wait = lastPointerSent + POINTER_INTERVAL - Date.now();
  if (at === null || wait <= 0) {
    if (pointerTimer !== null) {
      clearTimeout(pointerTimer);
      pointerTimer = null;
    }
    lastPointerSent = Date.now();
    state.publish(CHANNELS.pointer, at);
  } else if (pointerTimer === null) {
    pointerTimer = setTimeout(() => {
      pointerTimer = null;
      lastPointerSent = Date.now();
      state.publish(CHANNELS.pointer, pendingPointer);
    }, wait);
  }
}

currentPreview.addEventListener("pointerdown", (event) => {
  if (gesture !== null || event.button > 0) {
    return;
  }
  try {
    currentPreview.setPointerCapture(event.pointerId);
  } catch {
    // The pointer is already gone
  }
  gesture = {
    id: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    mode: "waiting",
    timer: setTimeout(() => {
      if (gesture?.mode === "waiting") {
        gesture.mode = "point";
        currentPreview.classList.add("pointing");
        navigator.vibrate?.(8);
        point(slidePoint(event));
      }
    }, HOLD_DELAY),
  };
});

currentPreview.addEventListener("pointermove", (event) => {
  if (gesture === null || event.pointerId !== gesture.id) {
    return;
  }
  if (
    gesture.mode === "waiting" &&
    Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > MOVE_SLOP
  ) {
    gesture.mode = "swipe";
    clearTimeout(gesture.timer);
  } else if (gesture.mode === "point") {
    point(slidePoint(event));
  }
});

const endGesture = (event: PointerEvent, cancelled: boolean) => {
  if (gesture === null || event.pointerId !== gesture.id) {
    return;
  }
  clearTimeout(gesture.timer);
  if (gesture.mode === "point") {
    currentPreview.classList.remove("pointing");
    point(null);
  } else if (gesture.mode === "swipe" && !cancelled) {
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      command({ action: dx < 0 ? "next" : "previous" });
    }
  }
  gesture = null;
};
currentPreview.addEventListener("pointerup", (event) => endGesture(event, false));
currentPreview.addEventListener("pointercancel", (event) => endGesture(event, true));
currentPreview.addEventListener("contextmenu", (event) => event.preventDefault());

// Keeping the screen on

let wakeLock: { release(): Promise<void> } | null = null;

async function requestWakeLock(): Promise<void> {
  const lock = (navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<any> } })
    .wakeLock;
  if (lock === undefined || wakeLock !== null || document.visibilityState !== "visible") {
    return;
  }
  try {
    const sentinel = await lock.request("screen");
    wakeLock = sentinel;
    sentinel.addEventListener?.("release", () => {
      wakeLock = null;
    });
  } catch {
    // Not allowed, like in low-power mode
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    void requestWakeLock();
  }
});

// The Audience tab

const audience = createAudiencePanel(state, {
  onAwaiting: (awaiting) => {
    badge.hidden = awaiting === 0;
    badge.textContent = String(awaiting);
    audienceTab.setAttribute(
      "aria-label",
      awaiting === 0 ? "Audience" : `Audience, ${awaiting} awaiting approval`,
    );
  },
});
audiencePanel.appendChild(audience.element);

// Tabs

function selectTab(tab: "slides" | "audience"): void {
  const isSlides = tab === "slides";
  slidesTab.setAttribute("aria-selected", String(isSlides));
  audienceTab.setAttribute("aria-selected", String(!isSlides));
  document.body.dataset.tab = tab;
  content.scrollTop = 0;
}

slidesTab.addEventListener("click", () => selectTab("slides"));
audienceTab.addEventListener("click", () => selectTab("audience"));
selectTab("slides");

// Refusals

/** Why the remote can't be used, with the label for a button to try again. */
function getProblem(): { heading: string; text: string; label: string } | null {
  const { connection, refusal } = state;
  const isMissingKey = relay === null || key === "";
  if (
    isMissingKey ||
    (connection === "refused" && (refusal?.code ?? "not-allowed") === "not-allowed")
  ) {
    return {
      heading: "This remote link is out of date",
      text: "Scan the QR code in the presenter's navigator again to get a new link.",
      label: "Try again",
    };
  }
  if (connection === "waiting" && refusal?.code === "room-not-found") {
    return {
      heading: "This presentation hasn't started yet",
      text: "This page connects by itself when it does.",
      label: "Try now",
    };
  }
  if (connection === "waiting" || connection === "refused") {
    return {
      heading: "The remote can't connect",
      text: refusal?.message ?? ENDED.message,
      label: connection === "waiting" ? "Try now" : "Try again",
    };
  }
  return null;
}

function renderAll(): void {
  const problem = getProblem();
  document.body.classList.toggle("refused", problem !== null);
  if (problem !== null) {
    const { heading, text, label } = problem;
    update(
      content,
      notice("reset", heading, text, socket && { label, onclick: () => socket.retry() }),
    );
    return;
  }
  if (content.firstElementChild !== slidesPanel) {
    replace(content, slidesPanel, audiencePanel);
  }
  drawTop();
  drawBanners();
  drawSlides();
  drawNav();
}

// Scanning a new QR code can open its link in this tab, which only changes the address's hash
window.addEventListener("hashchange", () => location.reload());

renderAll();
