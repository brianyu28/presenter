import { CONTROLS_ATTRIBUTE } from "./createControlStrip";

const ATTRIBUTE = "data-presenter-blank";
/** How long the slides take to fade out or back in, in milliseconds. */
const FADE_DURATION = 400;

const SLIDES = `> :not([${CONTROLS_ATTRIBUTE}])`;
// Fading the slides themselves, rather than covering them, leaves nothing to see at their edges
const STYLES = `
[${ATTRIBUTE}] { background: #000; }
[${ATTRIBUTE}] ${SLIDES} {
  transition: opacity ${FADE_DURATION}ms, visibility ${FADE_DURATION}ms !important;
}
[${ATTRIBUTE}="on"] ${SLIDES} { opacity: 0 !important; visibility: hidden !important; }
[${ATTRIBUTE}="on"] ${SLIDES} * { pointer-events: none !important; }
`;

/** Fades everything in a presentation's container to black, apart from the controls. */
export class BlankScreen {
  private isOn = false;
  private readonly style = document.createElement("style");
  private fadeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly container: HTMLElement) {
    this.style.textContent = STYLES;
    container.appendChild(this.style);
  }

  get isShown(): boolean {
    return this.isOn;
  }

  show(): void {
    clearTimeout(this.fadeTimer);
    this.isOn = true;
    this.container.setAttribute(ATTRIBUTE, "on");
  }

  hide(): void {
    this.isOn = false;
    this.container.setAttribute(ATTRIBUTE, "off");
    // The transition would otherwise slow down the slides' own changes
    this.fadeTimer = setTimeout(() => this.container.removeAttribute(ATTRIBUTE), FADE_DURATION);
  }

  destroy(): void {
    clearTimeout(this.fadeTimer);
    this.style.remove();
    this.container.removeAttribute(ATTRIBUTE);
  }
}
