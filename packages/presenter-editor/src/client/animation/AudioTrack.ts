import { isTimedPresentation, type Presentation, type Soundtrack } from "presenter";

import type { Editor } from "../editor";
import { FRAME_TOLERANCE } from "./video";

/** Peaks of the audio per second, which is enough to see words in a waveform. */
const PEAKS_PER_SECOND = 200;
/** How long scrubbing plays the audio for, in milliseconds. */
const SCRUB_LENGTH = 120;
/** How long to work out the waveform for before letting the page respond, in milliseconds */
const WORK_LENGTH = 10;

/** The highest and lowest levels in each part of the audio. */
export interface Waveform {
  readonly peaksPerSecond: number;
  readonly highs: Float32Array;
  readonly lows: Float32Array;
}

/**
 * A presentation's soundtrack: its audio for playing, its waveform for drawing, and markers that
 * someone puts where they hear something, to line animations up with.
 */
export class AudioTrack {
  soundtrack: Soundtrack | null = null;
  /** Whether the presentation plays as a video, with or without audio */
  isVideo = false;
  waveform: Waveform | null = null;
  private audio: HTMLAudioElement | null = null;
  private url: string | null = null;
  private scrubTimeout = 0;
  /** Markers that haven't been saved with the project's settings yet */
  private unsavedMarkers: readonly number[] | null = null;
  /** Where markers were kept before they were saved with the project, to move them there */
  private legacyKey = "";
  private legacyMarkers: number[] = [];

  constructor(private readonly editor: Editor) {}

  /** Loads the soundtrack of a presentation that has loaded, if it has one and it's changed. */
  update(presentation: Presentation, pageUrl: string): void {
    this.soundtrack = presentation.soundtrack;
    this.isVideo = isTimedPresentation(presentation);
    this.legacyKey = `presenterEditor:markers:${new URL(pageUrl).pathname}:${presentation.title}`;
    this.legacyMarkers = loadLegacyMarkers(this.legacyKey);
    this.moveLegacyMarkers();
    const url = this.soundtrack === null ? null : new URL(this.soundtrack.src, pageUrl).href;
    if (url === this.url) {
      return;
    }
    this.url = url;
    this.unsavedMarkers = null;
    this.audio?.pause();
    this.audio = url === null ? null : new Audio(url);
    this.waveform = null;
    if (url !== null) {
      this.audio!.preload = "auto";
      void loadWaveform(url, () => this.url === url).then(
        (waveform) => {
          if (this.url === url) {
            this.waveform = waveform;
            this.editor.animationControls.updateTimeline();
          }
        },
        (error) => console.warn("Could not load the soundtrack's waveform:", error),
      );
    }
  }

  /** Where the audio is, as a time in the video, in milliseconds. */
  get time(): number {
    return (this.audio?.currentTime ?? 0) * 1000 - (this.soundtrack?.start ?? 0);
  }

  /** Whether the audio has played to its end, which can be before the video's. */
  get hasEnded(): boolean {
    return this.audio?.ended ?? false;
  }

  /** Plays the audio from a time in the video. Returns false if there's no audio to play. */
  async play(videoTime: number): Promise<boolean> {
    const { audio, soundtrack } = this;
    if (audio === null || soundtrack === null) {
      return false;
    }
    window.clearTimeout(this.scrubTimeout);
    const time = Math.max(0, (soundtrack.start + videoTime) / 1000);
    // Past its end, the audio would start again from its beginning
    if (time >= audio.duration) {
      return false;
    }
    audio.currentTime = time;
    try {
      await audio.play();
      return true;
    } catch (error) {
      // Pausing before it starts stops it from starting, which isn't a problem
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        console.warn("Could not play the soundtrack:", error);
      }
      return false;
    }
  }

  pause(): void {
    this.audio?.pause();
  }

  /** Plays a moment of the audio, so that it can be heard while dragging through it. */
  scrub(videoTime: number): void {
    const { audio, soundtrack } = this;
    if (audio === null || soundtrack === null) {
      return;
    }
    window.clearTimeout(this.scrubTimeout);
    audio.currentTime = Math.max(0, (soundtrack.start + videoTime) / 1000);
    void audio.play().catch(() => {});
    this.scrubTimeout = window.setTimeout(() => audio.pause(), SCRUB_LENGTH);
  }

  /**
   * Times in the video where someone heard something, in milliseconds, which are saved in the
   * project's settings for its soundtrack.
   */
  get markers(): readonly number[] {
    const src = this.markersKey;
    return src === undefined
      ? []
      : (this.unsavedMarkers ??
          this.editor.settings.files.project.settings.markers?.[src] ??
          this.legacyMarkers);
  }

  /**
   * The soundtrack's file, the same whether or not its `src` starts with a slash, or empty for a
   * video without one
   */
  private get markersKey(): string | undefined {
    return this.isVideo ? (this.soundtrack?.src.replace(/^\.?\//, "") ?? "") : undefined;
  }

  addMarker(videoTime: number): void {
    const time = Math.round(videoTime);
    if (!this.markers.some((marker) => Math.abs(marker - time) < FRAME_TOLERANCE)) {
      this.saveMarkers([...this.markers, time].sort((a, b) => a - b));
    }
  }

  removeMarker(videoTime: number): void {
    this.saveMarkers(this.markers.filter((marker) => marker !== videoTime));
  }

  private saveMarkers(markers: readonly number[]): void {
    const src = this.markersKey;
    if (src === undefined) {
      return;
    }
    // They're shown straight away, while they're saved
    this.unsavedMarkers = markers;
    void this.editor.settings
      .change("project", { markers: { [src]: markers.length > 0 ? markers : null } })
      .then(() => {
        if (this.unsavedMarkers === markers) {
          this.unsavedMarkers = null;
        }
      });
    localStorage.removeItem(this.legacyKey);
    this.legacyMarkers = [];
  }

  /**
   * Saves markers from older versions of the editor, which kept them in the browser, with the
   * project instead, once its settings have loaded.
   */
  private moveLegacyMarkers(): void {
    const { files } = this.editor.settings;
    const src = this.markersKey;
    if (
      src !== undefined &&
      files.project.path !== "" &&
      files.project.settings.markers?.[src] === undefined &&
      this.legacyMarkers.length > 0
    ) {
      this.saveMarkers(this.legacyMarkers);
    }
  }
}

/**
 * Loads audio and works out its waveform, a little at a time so that the page keeps responding,
 * unless it's no longer needed.
 */
async function loadWaveform(url: string, isNeeded: () => boolean): Promise<Waveform> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}`);
  }
  const context = new OfflineAudioContext(1, 1, 44_100);
  const buffer = await context.decodeAudioData(await response.arrayBuffer());
  const samplesPerPeak = Math.max(1, Math.floor(buffer.sampleRate / PEAKS_PER_SECOND));
  const count = Math.ceil(buffer.length / samplesPerPeak);
  const highs = new Float32Array(count);
  const lows = new Float32Array(count);
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) =>
    buffer.getChannelData(index),
  );
  let workStart = performance.now();
  for (let peak = 0; peak < count; peak++) {
    if (performance.now() - workStart > WORK_LENGTH) {
      await new Promise((resolve) => setTimeout(resolve));
      if (!isNeeded()) {
        throw new Error("The soundtrack changed");
      }
      workStart = performance.now();
    }
    let high = 0;
    let low = 0;
    const end = Math.min(buffer.length, (peak + 1) * samplesPerPeak);
    for (let sample = peak * samplesPerPeak; sample < end; sample++) {
      for (const channel of channels) {
        const value = channel[sample]!;
        high = Math.max(high, value);
        low = Math.min(low, value);
      }
    }
    highs[peak] = high;
    lows[peak] = low;
  }
  return { peaksPerSecond: buffer.sampleRate / samplesPerPeak, highs, lows };
}

function loadLegacyMarkers(key: string): number[] {
  try {
    const markers = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(markers) ? markers.filter((marker) => typeof marker === "number") : [];
  } catch {
    return [];
  }
}
