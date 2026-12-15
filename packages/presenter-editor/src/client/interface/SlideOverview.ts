import type { Editor } from "../editor";
import type { Session } from "../session/PresentationFrame";
import { GridView } from "./GridView";
import { createElement } from "./dom";
import { createIcon } from "./icons";
import { SlideList } from "./SlideList";

/** The list of slides, and the grid of all of them. */
export class SlideOverview {
  readonly slideList = new SlideList({
    onSelect: (index) => this.editor.navigation.goTo(index),
    onContextMenu: (index, event) => this.editor.contextMenus.showSlideMenu(index, event),
    onMove: (from, to) => void this.editor.slideEdits.move(from, to),
  });
  readonly gridView = new GridView({
    onSelect: (index) => this.editor.navigation.goTo(index),
    onMove: (from, to) => void this.editor.slideEdits.move(from, to),
    onClose: () => this.toggleGrid(false),
    getSections: () => this.getSlideSections(),
  });
  readonly gridButton = createElement(
    "button",
    {
      className: "icon-button",
      title: "See all slides (`)",
      ariaLabel: "See all slides",
      onclick: () => this.toggleGrid(),
    },
    [createIcon("grid")],
  );

  constructor(private readonly editor: Editor) {}

  /** Shows the slides of a presentation that has loaded. */
  onReady(session: Session, slideIndex: number): void {
    this.slideList.update(session.renderer, session.presentation);
    this.gridView.update(session, slideIndex);
  }

  toggleGrid(isOpen = !this.gridView.isOpen): void {
    this.gridView.setOpen(isOpen);
    this.gridButton.ariaPressed = String(isOpen);
  }

  /** Returns the folder of each slide's code, relative to the project, to group slides by. */
  private async getSlideSections(): Promise<(string | null)[]> {
    const slides = this.editor.session?.presentation.slides ?? [];
    const calls = await Promise.all(
      slides.map((slide) => this.editor.source.loadSlideCalls(slide)),
    );
    return calls.map((slideCalls) => {
      const displayPath = slideCalls[0]?.displayPath;
      if (displayPath === undefined) {
        return null;
      }
      // Slides at the top of the project's code aren't in a section of their own
      const directory = displayPath.split("/").slice(0, -1).join("/");
      return directory.replace(/^src(\/|$)/, "") || null;
    });
  }
}
