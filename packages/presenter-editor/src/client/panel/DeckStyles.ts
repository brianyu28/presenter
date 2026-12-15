import type { Color, Presentation, SlideObject } from "presenter";

import type { ThemeGroup, ThemeValue } from "../../shared/protocol";
import { api } from "../api";
import type { Editor } from "../editor";
import { createElement } from "../interface/dom";
import { getChildren } from "../session/objects";
import { isColor } from "../values";
import { getPalette, PaletteColor } from "./colorInput";
import { FONT_LIST_ID } from "./propertyInput";

/** The colors and fonts that the presentation uses. */
export class DeckStyles {
  /** Fonts that the presentation uses, to suggest */
  readonly fontList = createElement("datalist", { id: FONT_LIST_ID });
  /** The colors that the presentation uses, once they've been counted */
  private palette: PaletteColor[] | null = null;

  constructor(private readonly editor: Editor) {}

  /** Changes one of the theme's values, and returns whether it worked. */
  async setThemeValue(group: ThemeGroup, value: ThemeValue, text: string): Promise<boolean> {
    let didSucceed = false;
    await this.editor.edits.run(async () => {
      const { agents, edits, frame } = this.editor;
      if (agents.isLocked()) {
        return;
      }
      const history = await api.setThemeValue({ file: group.file, value, text });
      edits.showHistory(history);
      didSucceed = true;
      if (history.didChange) {
        await frame.waitForReload();
      }
    });
    return didSucceed;
  }

  /** Returns the colors that the presentation uses the most. */
  getColors(): PaletteColor[] {
    const { session } = this.editor;
    if (this.palette === null && session !== null) {
      const colors: Color[] = [];
      visitObjects(session.presentation, (object) => {
        for (const [key, value] of Object.entries(object)) {
          if (/color$/i.test(key) && key !== "previewColor" && isColor(value)) {
            colors.push(value);
          }
        }
      });
      this.palette = getPalette(colors);
    }
    return this.palette ?? [];
  }

  /** Looks at what a presentation uses, now that it has loaded. */
  onReady(presentation: Presentation): void {
    this.palette = null;
    const fonts = new Set<string>();
    visitObjects(presentation, (object) => {
      const { fontFamily } = object as unknown as Partial<Record<string, unknown>>;
      if (typeof fontFamily === "string" && fontFamily !== "") {
        fonts.add(fontFamily);
      }
    });
    this.fontList.replaceChildren(
      ...[...fonts].sort().map((font) => createElement("option", { value: font })),
    );
  }
}

/** Visits every object on every slide, including what's in groups. */
function visitObjects({ slides }: Presentation, visit: (object: SlideObject) => void): void {
  const visitAll = (objects: SlideObject[]) => {
    for (const object of objects) {
      visit(object);
      visitAll(getChildren(object));
    }
  };
  slides.forEach(({ objects }) => visitAll(objects));
}
