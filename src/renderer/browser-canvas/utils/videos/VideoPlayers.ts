import type { Video } from "../../../../objects/Video";
import { UnifiedCanvasContext } from "../../types/UnifiedCanvasContext";
import { getSlidePlacement } from "../getSlidePlacement";
import {
  findByIdentity,
  FrameIdentities,
  IdentifyArgs,
  isLeavingCopy,
  ObjectIdentity,
} from "../ObjectIdentity";
import { LiveFrame, VideoPlayer } from "./VideoPlayer";

interface ShowArgs extends IdentifyArgs {
  readonly ctx: UnifiedCanvasContext;
  readonly object: Video;
  readonly opacity: number;
}

/** What browsers count as someone using a page, which lets it play sound. */
const GESTURES = ["keydown", "pointerup"];

/** Plays the videos on the slide that's being presented, and draws it again for their new frames. */
export class VideoPlayers {
  private readonly players = new Set<VideoPlayer>();
  private readonly abortController = new AbortController();
  /** Whether videos have to be silent for now */
  isMuted = false;
  /** Whether videos wait where they are for now */
  isPaused = false;
  /** Draws the slide once for all of its videos, or `null` if none has a new frame */
  private drawId: number | null = null;

  /** Videos in the frame that's being drawn */
  private readonly drawn = new Set<VideoPlayer>();
  private readonly identities = new FrameIdentities();
  private readonly leavingIdentities = new FrameIdentities();
  private slideIndex = 0;

  constructor(
    private readonly drawSlide: () => void,
    /** Called with each video once it has its first frame */
    private readonly onLoad: (src: string, video: HTMLVideoElement) => void,
  ) {
    const { signal } = this.abortController;
    const pauseWhileHidden = () => {
      if (document.hidden) {
        this.players.forEach((player) => player.pauseIfTimed());
      } else {
        this.requestDraw();
      }
    };
    document.addEventListener("visibilitychange", pauseWhileHidden, { signal });
  }

  startFrame(slideIndex: number): void {
    this.slideIndex = slideIndex;
    this.drawn.clear();
    this.identities.clear();
    this.leavingIdentities.clear();
  }

  /** Matches a video to how it is on the slide, and returns what to draw for it. */
  show(args: ShowArgs): LiveFrame {
    const { ctx, object: video, opacity } = args;
    const { src } = video;
    if (!src) {
      return null;
    }
    const isLeaving = isLeavingCopy(args);
    const identity = (isLeaving ? this.leavingIdentities : this.identities).add(args);
    const player = this.find(video, identity, isLeaving) ?? this.create(src, video, identity);
    const isArriving = !isLeaving && player.slideIndex !== this.slideIndex;
    this.drawn.add(player);
    player.identity = identity;
    player.slideIndex = isLeaving ? null : this.slideIndex;
    return player.update(video, opacity * getSlidePlacement(ctx).opacity, this, isArriving);
  }

  /** Finds the player that a video already has. In a transition, both slides can have the same one. */
  private find(video: Video, identity: ObjectIdentity, isLeaving: boolean) {
    const unused = [...this.players].filter(
      (player) => !this.drawn.has(player) && player.canShow(video),
    );
    const isHere = (player: VideoPlayer) => player.slideIndex === this.slideIndex;
    const elsewhere = unused.filter((player) => !isHere(player));
    return findByIdentity(
      isLeaving ? elsewhere : [...unused.filter(isHere), ...elsewhere],
      identity,
    );
  }

  private create(src: string, video: Video, identity: ObjectIdentity): VideoPlayer {
    const player = new VideoPlayer(src, {
      onLoad: (element) => this.onLoad(src, element),
      onFrame: () => this.requestDraw(),
      onBlocked: () => this.muteUntilGesture(),
    });
    const other = findByIdentity([...this.players], identity);
    if (other?.canShow(video)) {
      player.continueFrom(other);
    } else if (other?.slideIndex === this.slideIndex && !this.drawn.has(other)) {
      // Its `src` changed
      this.remove(other);
    }
    this.players.add(player);
    return player;
  }

  private remove(player: VideoPlayer): void {
    this.players.delete(player);
    player.destroy();
  }

  /** Pauses all of the videos, or lets the ones that were playing continue. */
  setPaused(isPaused: boolean): void {
    this.isPaused = isPaused;
    this.requestDraw();
  }

  endFrame(): void {
    for (const player of [...this.players]) {
      if (this.drawn.has(player)) {
        continue;
      }
      if (player.slideIndex === this.slideIndex) {
        // It's still on the slide, but in something that isn't drawn now, like a hidden group
        player.pause();
      } else {
        this.remove(player);
      }
    }
  }

  destroy(): void {
    this.abortController.abort();
    cancelAnimationFrame(this.drawId ?? 0);
    this.players.forEach((player) => player.destroy());
    this.players.clear();
  }

  private requestDraw(): void {
    this.drawId ??= requestAnimationFrame(() => {
      this.drawId = null;
      this.drawSlide();
    });
  }

  /** Plays videos silently until the browser allows sound. */
  private muteUntilGesture(): void {
    if (this.isMuted || this.abortController.signal.aborted) {
      return;
    }
    this.isMuted = true;
    console.warn(
      "Videos are silent or paused until someone clicks or presses a key, which browsers require.",
    );
    const gesture = new AbortController();
    const signal = AbortSignal.any([gesture.signal, this.abortController.signal]);
    const unmute = () => {
      gesture.abort();
      this.isMuted = false;
      // Right away, since the browser only allows it for a moment
      this.drawSlide();
    };
    GESTURES.forEach((event) => window.addEventListener(event, unmute, { capture: true, signal }));
    this.requestDraw();
  }
}
