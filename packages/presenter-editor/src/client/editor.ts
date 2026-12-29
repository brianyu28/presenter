import "./editor.css";
import "./animation/video.css";
import "./three/three.css";

import type { Slide } from "presenter";

import { AgentController } from "./agent/AgentController";
import { AnimationControls } from "./animation/AnimationControls";
import { AnimationEdits } from "./animation/AnimationEdits";
import { CurrentBuild } from "./animation/CurrentBuild";
import { AudioTrack } from "./animation/AudioTrack";
import { getShownBuild } from "./animation/video";
import { api } from "./api";
import { DragGuides } from "./canvas/DragGuides";
import { Dragging } from "./canvas/Dragging";
import { Nudging } from "./canvas/Nudging";
import { PointerInput } from "./canvas/PointerInput";
import { MotionGhost } from "./canvas/MotionGhost";
import { Overlay } from "./canvas/Overlay";
import { Playback } from "./canvas/Playback";
import { Pointing } from "./canvas/Pointing";
import { Preview } from "./canvas/Preview";
import { Stage } from "./canvas/Stage";
import { getThreeApi } from "./three/threeApi";
import { TextEditor } from "./text/TextEditor";
import { EquationEditor } from "./equation/EquationEditor";
import { ObjectEdits } from "./edits/ObjectEdits";
import { ObjectInsertion } from "./edits/ObjectInsertion";
import { PropertyEdits } from "./edits/PropertyEdits";
import { SlideEdits } from "./edits/SlideEdits";
import { ContextMenus } from "./interface/ContextMenus";
import { createElement } from "./interface/dom";
import { Header } from "./interface/Header";
import { Keyboard } from "./interface/Keyboard";
import { Messages } from "./interface/Messages";
import { SettingsController } from "./interface/SettingsController";
import { SlideOverview } from "./interface/SlideOverview";
import { DeckStyles } from "./panel/DeckStyles";
import { PropertiesPanel } from "./panel/PropertiesPanel";
import { SidePanel } from "./panel/SidePanel";
import { EditHistory } from "./session/EditHistory";
import { EditQueue } from "./session/EditQueue";
import { Navigation, Position } from "./session/Navigation";
import { PresentationFrame, Session } from "./session/PresentationFrame";
import { Selection } from "./session/Selection";
import { SourceInfo } from "./session/SourceInfo";

/**
 * The editor, which each part of is a class of its own that gets to the others through this one.
 *
 * - `session`: the presentation that's loaded, what's showing and selected, and the code it's from
 * - `canvas`: what's drawn on top of the slide, and what the pointer does there
 * - `edits` and `animation`: the changes that can be made
 * - `panel`, `interface`, and `agent`: everything around the slide
 *
 * Anything that changes the code, or that depends on what it is, goes through the `EditQueue`.
 */
export class Editor {
  // What's around the slide
  readonly messages = new Messages();
  readonly settings = new SettingsController(this);
  readonly keyboard = new Keyboard(this);
  readonly contextMenus = new ContextMenus(this);
  readonly overview = new SlideOverview(this);

  // The presentation
  readonly frame = new PresentationFrame(this);
  readonly history = new EditHistory(this);
  readonly edits = new EditQueue(this);
  readonly navigation = new Navigation(this);
  readonly selection = new Selection(this);
  readonly source = new SourceInfo(this);
  readonly build = new CurrentBuild(this);
  readonly audio = new AudioTrack(this);

  // The slide, where each of these goes on top of the ones before it
  readonly preview = new Preview(this);
  readonly playback = new Playback(this);
  readonly pointing = new Pointing(this);
  readonly ghost = new MotionGhost(this);
  readonly pointerInput = new PointerInput(this);
  readonly overlay = new Overlay(this);
  readonly stage = new Stage(this);
  readonly guides = new DragGuides(this);
  readonly dragging = new Dragging(this);
  readonly nudging = new Nudging(this);
  readonly textEditor = new TextEditor(this);
  readonly equationEditor = new EquationEditor(this);

  // Changes
  readonly propertyEdits = new PropertyEdits(this);
  readonly objectEdits = new ObjectEdits(this);
  readonly insertion = new ObjectInsertion(this);
  readonly slideEdits = new SlideEdits(this);
  readonly animations = new AnimationEdits(this);

  // Panels, which show what's above
  readonly animationControls = new AnimationControls(this);
  readonly agents = new AgentController(this);
  readonly styles = new DeckStyles(this);
  readonly propertiesPanel = new PropertiesPanel(this);
  readonly sidePanel = new SidePanel(this);
  readonly header = new Header(this);

  /** The presentation, or null while it loads or if it can't */
  get session(): Session | null {
    return this.frame.session;
  }

  get position(): Position {
    return this.navigation.position;
  }

  get slide(): Slide | null {
    return this.navigation.slide;
  }

  start(): void {
    const { agents, animationControls, insertion, messages, overview, settings } = this;
    document.body.append(
      this.header.element,
      createElement("div", { className: "columns" }, [
        overview.slideList.element,
        createElement("div", { className: "center" }, [
          createElement("div", { className: "workspace" }, [
            this.stage.workspace,
            this.stage.zoomControls,
            agents.composerSlot,
          ]),
          animationControls.timeline.element,
          overview.gridView.element,
        ]),
        this.sidePanel.element,
      ]),
      messages.message,
      messages.note,
      this.navigation.goBox,
      insertion.imageInput,
      insertion.models.input,
      this.styles.fontList,
      settings.dialog.element,
      this.keyboard.shortcutsDialog.element,
    );
    this.sidePanel.start();
    this.onSettingsChange();
    messages.showMessage("Loading presentation…");
    this.header.start();
    this.stage.start();
    this.pointerInput.start();
    this.nudging.start();
    this.keyboard.start();
    this.overlay.element.addEventListener("contextmenu", (event) =>
      this.contextMenus.showObjectMenu(event),
    );
    this.stage.workspace.addEventListener("dragover", (event) => event.preventDefault());
    this.stage.workspace.addEventListener("drop", (event) => insertion.onDrop(event));

    this.frame.start();
    void settings.load().then(() => agents.load());
    // Edits from before the page was refreshed can still be undone
    api.getHistory().then((history) => this.history.show(history), console.warn);
  }

  /** Draws the slide again, after something has changed how it looks. */
  refresh(): void {
    this.navigation.redraw();
    this.session?.hitTester.reset();
    this.overlay.showSelection();
  }

  /** Shows a presentation that has loaded, which could be because of an edit. */
  onReady(session: Session): void {
    const { build, edits, insertion, navigation, overview, selection } = this;
    try {
      const { slides, title } = session.presentation;
      this.overlay.element.hidden = false;
      document.title = `${title} – Presenter Editor`;
      this.header.setTitle(title);
      this.header.setModelsShown(getThreeApi(this) !== null);
      this.styles.onReady(session.presentation);
      this.audio.update(
        session.presentation,
        new URL(document.body.dataset["presentation"] ?? "/", window.location.href).href,
      );
      this.messages.onReady();
      this.stage.layOut();

      const wasUndone = this.history.isChanging;
      const result = edits.getResult(session);
      const position = result.position ?? this.position;
      const slideIndex = Math.min(position.slideIndex, slides.length - 1);
      const buildCount = slides[slideIndex]?.animations.length ?? 0;
      overview.onReady(session, slideIndex);
      navigation.showBuild(
        slideIndex,
        getShownBuild(
          slides[slideIndex],
          Math.min(position.buildIndex, buildCount),
          this.audio.isVideo,
        ),
      );
      if (result.partIndex !== undefined) {
        build.activePartIndex = result.partIndex;
      } else if (build.activePartIndex !== null && build.activePartIndex >= build.parts.length) {
        build.activePartIndex = null;
      }
      if (result.selection !== undefined) {
        selection.selectPaths(result.selection);
      } else {
        selection.restore(wasUndone);
      }
    } finally {
      // Something going wrong in showing it mustn't keep edits waiting
      edits.finishEdit(session);
    }
    // An edit could have added or changed a component
    void insertion.loadComponents();
  }

  /** Stops using a presentation, since it's about to reload. */
  onUnload(): void {
    this.nudging.cancel();
    this.dragging.cancel();
    this.textEditor.close(true);
    this.equationEditor.close(true);
    this.playback.cancel();
    this.preview.forget();
    this.overview.slideList.pause();
  }

  /** Explains an error that stopped the presentation from loading, or undoes what caused it. */
  onLoadError(message: string): void {
    // An agent could be partway through changing something
    if (
      !this.agents.isRunning &&
      !this.edits.undoEdit(`That edit caused an error, so it was undone: ${message}`)
    ) {
      this.messages.showMessage(`The presentation has an error: ${message}`);
    }
  }

  /** Says that the presentation is taking a while to load, which isn't a problem by itself. */
  onSlowLoad(): void {
    // Agents say what they're doing themselves
    if (!this.agents.isRunning) {
      this.messages.showLoading("The presentation is still loading…");
    }
  }

  /** Explains why a presentation didn't load, and returns whether to show its page as it is. */
  onLoadFailure(): boolean {
    const isUndoing = this.edits.undoEdit(
      "That edit stopped the presentation from loading, so it was undone.",
    );
    if (this.agents.isRunning || isUndoing) {
      return false;
    }
    this.overlay.element.hidden = true;
    const { loadError } = this.frame;
    this.messages.showMessage(
      loadError === null
        ? "The presentation hasn’t loaded. There may be an error in its code."
        : `The presentation hasn’t loaded: ${loadError}`,
    );
    return true;
  }

  /** Makes everything match the settings, besides what only looks at them when it's needed. */
  onSettingsChange(): void {
    const { appearance, panelWidth, showPanel, showSlides, showTimeline, timelineHeight, vimKeys } =
      this.settings.current;
    document.documentElement.style.colorScheme =
      appearance === "system" ? "light dark" : appearance;
    this.sidePanel.codePanel.setVimKeys(vimKeys);
    this.animationControls.timeline.setLayout({ isVisible: showTimeline, height: timelineHeight });
    this.overview.slideList.element.hidden = !showSlides;
    this.sidePanel.element.hidden = !showPanel;
    this.sidePanel.setWidth(panelWidth);
    this.agents.updateComposer();
    // Markers in a video are saved with the settings
    this.animationControls.updateTimeline();
    if (this.sidePanel.isShowing("code")) {
      void this.propertiesPanel.update();
    }
  }
}

new Editor().start();
