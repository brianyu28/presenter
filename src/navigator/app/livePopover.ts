import { drawQRCode } from "../../live/client/liveOverlay";
import type { LiveSessionStatus } from "../../live/client/LiveSession";
import { h, plural, replace } from "../../live/pages/shared/dom";
import { place, update } from "../../live/pages/shared/update";
import { SessionAction } from "../link";
import { ControllerState } from "../shared/ControllerState";
import { confirmClear, copyField, switchButton } from "../shared/widgets";

export interface LivePopover {
  /** The top bar's chip, which shows the live talk's status and opens the popover. */
  readonly chip: HTMLElement;
  readonly element: HTMLElement;
  readonly isOpen: boolean;
  setOpen(isOpen: boolean): void;
  /** Shows the deck's live talk, or hides the chip if it isn't live. */
  set(session: LiveSessionStatus | null): void;
}

const STATUS_TEXT: Record<LiveSessionStatus["status"], string> = {
  connecting: "Connecting to the relay…",
  connected: "Live",
  reconnecting: "Reconnecting…",
  waiting: "Waiting for the relay…",
  refused: "Not connected",
  closed: "Stopped",
};

/**
 * The live talk's details: whether it's live, who's joined, the links for the audience and the
 * phone remote, and ways to sign in to the relay, open it to the internet and clear responses.
 */
export function createLivePopover(
  state: ControllerState,
  sessionAction: (action: SessionAction) => void,
  signal: AbortSignal,
): LivePopover {
  const chip = h("button", {
    class: "live-chip",
    type: "button",
    "aria-haspopup": "dialog",
    "aria-expanded": "false",
    hidden: true,
  });
  const element = h("div", {
    class: "nav-popover",
    role: "dialog",
    "aria-label": "Live presentation",
    tabindex: "-1",
    hidden: true,
  });
  // Kept between draws, so that what's typed in it survives updates
  const credentialField = h("input", {
    key: "credential",
    keep: true,
    class: "field",
    type: "password",
    placeholder: "Relay secret or invite",
    autocomplete: "off",
    "aria-label": "Relay secret or invite",
  });
  const qrCanvas = h("canvas", {
    class: "qr",
    role: "img",
    "aria-label": "QR code for the remote control",
    key: "qr",
    keep: true,
  });
  let session: LiveSessionStatus | null = null;
  let drawnRemoteUrl: string | null = null;
  let isClearing = false;

  function drawChip(current: LiveSessionStatus): void {
    const { status } = current;
    chip.dataset.status = current.live ? status : "off";
    replace(
      chip,
      h("span", { class: "status-dot" }),
      !current.live
        ? "Not live"
        : status === "connected"
          ? `${current.presence.viewers} joined`
          : current.error?.code === "replaced"
            ? "In another window"
            : status === "refused" || status === "closed"
              ? "Can't connect"
              : "Connecting…",
    );
  }

  function draw(): void {
    if (session === null) {
      return;
    }
    const current = session;
    const liveSwitch = switchButton(
      current.live,
      () => sessionAction({ type: "live", on: !current.live }),
      { ariaLabel: "Live" },
    );
    if (!current.live) {
      update(
        element,
        h(
          "div",
          { class: "popover-head", key: "head" },
          h("div", null, h("h2", { class: "popover-title" }, "Not live")),
          liveSwitch,
        ),
      );
      return;
    }
    if (current.remoteUrl !== null && current.remoteUrl !== drawnRemoteUrl) {
      drawnRemoteUrl = current.remoteUrl;
      void drawQRCode(qrCanvas, current.remoteUrl);
    }
    const isTunnelOn = current.tunnelStatus === "on" || current.tunnelStatus === "starting";
    const setClearing = (value: boolean) => {
      isClearing = value;
      draw();
      element.focus({ preventScroll: true });
    };
    update(
      element,
      h(
        "div",
        { class: "popover-head", key: "head" },
        h(
          "div",
          null,
          h("h2", { class: "popover-title" }, STATUS_TEXT[current.status]),
          h(
            "p",
            { class: "muted small" },
            `${plural(current.presence.viewers, "person", "people")} · ${plural(
              current.presence.remotes,
              "remote",
              "remotes",
            )}`,
          ),
        ),
        liveSwitch,
      ),
      current.error !== null
        ? h("p", { class: "popover-error", key: "error", role: "status" }, current.error.message)
        : null,
      current.error?.code === "replaced"
        ? h(
            "div",
            { class: "popover-row", key: "take-over" },
            h(
              "button",
              {
                class: "button small",
                type: "button",
                onclick: () => sessionAction({ type: "take-over" }),
              },
              "Use this window",
            ),
          )
        : null,
      current.needsCredential
        ? h(
            "form",
            {
              class: "popover-row",
              key: "credential",
              onsubmit: (event: SubmitEvent) => {
                event.preventDefault();
                sessionAction({ type: "credential", text: credentialField.value });
                credentialField.value = "";
              },
            },
            place(credentialField),
            h("button", { class: "button small", type: "submit" }, "Connect"),
          )
        : null,
      current.audienceUrl === null
        ? null
        : h(
            "section",
            { class: "popover-section", key: "audience" },
            h("p", { class: "eyebrow" }, "Audience link"),
            copyField(current.audienceUrl, "Audience link"),
          ),
      current.remoteUrl === null
        ? null
        : h(
            "section",
            { class: "popover-section remote-section", key: "remote" },
            place(qrCanvas),
            h(
              "div",
              { class: "remote-details" },
              h("p", { class: "eyebrow" }, "Remote control"),
              copyField(current.remoteUrl, "Remote control link"),
            ),
          ),
      h(
        "div",
        { class: "popover-actions", key: "actions" },
        current.canStartTunnel
          ? switchButton(isTunnelOn, () => sessionAction({ type: "tunnel", on: !isTunnelOn }), {
              className: "popover-switch",
              disabled: current.tunnelStatus === "starting" || current.tunnelStatus === "stopping",
              label:
                current.tunnelStatus === "starting"
                  ? "Opening to internet…"
                  : current.tunnelStatus === "failed"
                    ? "Open to internet (didn't start)"
                    : "Open to internet",
            })
          : null,
        isClearing
          ? h(
              "div",
              { class: "popover-row" },
              confirmClear(
                "Clear every response in this presentation?",
                () => setClearing(false),
                () => {
                  state.clear(null);
                  setClearing(false);
                },
                !state.canModerate,
              ),
            )
          : h(
              "button",
              {
                class: "action secondary popover-clear",
                type: "button",
                disabled: !state.canModerate,
                onclick: () => setClearing(true),
              },
              "Clear all responses",
            ),
      ),
    );
  }

  function setOpen(isOpen: boolean): void {
    if (isOpen === !element.hidden) {
      return;
    }
    // Focus goes to the popover rather than something in it, so that keys still move the deck
    const hadFocus = element.contains(document.activeElement);
    element.hidden = !isOpen;
    chip.setAttribute("aria-expanded", String(isOpen));
    isClearing = false;
    if (isOpen) {
      draw();
      element.focus({ preventScroll: true });
    } else if (hadFocus) {
      chip.focus();
      if (!chip.matches(":focus-visible")) {
        chip.blur();
      }
    }
  }

  chip.addEventListener("click", () => setOpen(element.hidden !== false), { signal });
  document.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target as Node;
      if (!element.hidden && !element.contains(target) && !chip.contains(target)) {
        setOpen(false);
      }
    },
    { signal },
  );

  return {
    chip,
    element,
    get isOpen() {
      return !element.hidden;
    },
    setOpen,
    set: (value) => {
      session = value;
      chip.hidden = value === null;
      if (value === null) {
        setOpen(false);
        return;
      }
      drawChip(value);
      if (!element.hidden) {
        draw();
      }
    },
  };
}
