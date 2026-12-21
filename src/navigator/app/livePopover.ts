import { drawQRCode } from "../../live/client/liveOverlay";
import type { LiveSessionStatus } from "../../live/client/LiveSession";
import { h, plural, replace } from "../../live/pages/shared/dom";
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
    "aria-label": "Live talk",
    hidden: true,
  });
  // Kept between draws, so that what's typed in it survives updates
  const credentialField = h("input", {
    class: "field",
    type: "password",
    placeholder: "Relay secret or invite",
    autocomplete: "off",
    "aria-label": "Relay secret or invite",
  });
  const qrCanvas = h("canvas", { class: "qr" });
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
      replace(
        element,
        h(
          "div",
          { class: "popover-head" },
          h("h2", { class: "popover-title" }, "Not live"),
          liveSwitch,
        ),
      );
      return;
    }
    if (current.remoteUrl !== null && current.remoteUrl !== drawnRemoteUrl) {
      drawnRemoteUrl = current.remoteUrl;
      void drawQRCode(qrCanvas, current.remoteUrl);
    }
    const isTyping = document.activeElement === credentialField;
    const isTunnelOn = current.tunnelStatus === "on" || current.tunnelStatus === "starting";
    const setClearing = (value: boolean) => {
      isClearing = value;
      draw();
    };
    replace(
      element,
      h(
        "div",
        { class: "popover-head" },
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
      current.error !== null && !current.needsCredential
        ? h("p", { class: "popover-error" }, current.error.message)
        : null,
      current.needsCredential
        ? h(
            "form",
            {
              class: "popover-row",
              onsubmit: (event: SubmitEvent) => {
                event.preventDefault();
                sessionAction({ type: "credential", text: credentialField.value });
                credentialField.value = "";
              },
            },
            credentialField,
            h("button", { class: "button small", type: "submit" }, "Connect"),
          )
        : null,
      current.audienceUrl === null
        ? null
        : h(
            "section",
            { class: "popover-section" },
            h("p", { class: "eyebrow" }, "Audience link"),
            copyField(current.audienceUrl, "Audience link"),
          ),
      current.remoteUrl === null
        ? null
        : h(
            "section",
            { class: "popover-section remote-section" },
            qrCanvas,
            h(
              "div",
              { class: "remote-details" },
              h("p", { class: "eyebrow" }, "Remote control"),
              copyField(current.remoteUrl, "Remote control link"),
            ),
          ),
      h(
        "div",
        { class: "popover-actions" },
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
                () => setClearing(false),
                () => {
                  state.clear(null);
                  setClearing(false);
                },
              ),
            )
          : h(
              "button",
              {
                class: "action secondary popover-clear",
                type: "button",
                onclick: () => setClearing(true),
              },
              "Clear live responses",
            ),
      ),
    );
    if (isTyping && current.needsCredential) {
      credentialField.focus();
    }
  }

  function setOpen(isOpen: boolean): void {
    element.hidden = !isOpen;
    chip.setAttribute("aria-expanded", String(isOpen));
    isClearing = false;
    if (isOpen) {
      draw();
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
