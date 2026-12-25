import { getObjectChildren, type SlideObject } from "presenter";

import type { Point } from "../canvas/hitTesting";
import { pickThreeChild } from "../three/picking";
import type { Editor } from "../editor";
import { findItem, FoundItem } from "./lists";
import {
  findAncestry,
  getObjectAtPath,
  getPathToObject,
  getSiblingPath,
  isSamePath,
  ObjectPath,
} from "./objects";

export interface SelectedObject {
  readonly path: ObjectPath;
  readonly object: SlideObject;
  /** The objects that contain this one, starting with the outermost */
  readonly parents: SlideObject[];
  /** How many objects are next to this one, including itself */
  readonly siblingCount: number;
}

/** What's selected on the slide. */
export class Selection {
  /** The object that the panel is about */
  main: SelectedObject | null = null;
  /** Other objects that are selected along with the main one, which are always next to it */
  private extraPaths: ObjectPath[] = [];

  constructor(private readonly editor: Editor) {}

  get hasExtras(): boolean {
    return this.extraPaths.length > 0;
  }

  select(
    object: SlideObject | null,
    parents: SlideObject[] = [],
    partIndex = this.editor.build.getPartIndex(object),
  ): void {
    const { build, position, slide } = this.editor;
    if (slide?.source !== undefined) {
      // What's on a slide from a file like Markdown can only be changed there
      object = null;
    }
    build.activePartIndex = partIndex;
    const path =
      object === null || slide === null
        ? null
        : getPathToObject(slide, position.slideIndex, [...parents, object]);
    if (!isSamePath(path, this.main?.path) && (path !== null || this.main !== null)) {
      build.isChangingOriginal = false;
    }
    this.main =
      object === null || path === null
        ? null
        : { object, parents, path, siblingCount: this.getSiblings(parents).length };
    this.extraPaths = [];
    this.show();
  }

  /** Selects objects by where they are, which are all in the same list. The first is the main one. */
  selectPaths([path, ...extraPaths]: readonly ObjectPath[]): void {
    const { build, session } = this.editor;
    const object = path && session && getObjectAtPath(session.presentation, path);
    // These can be selected at the same time as any object
    const { activeAnimation, activePartIndex } = build;
    const shouldKeepPart =
      activeAnimation?.type === "Pause" ||
      // An undo can leave fewer parts than there were
      (activePartIndex !== null &&
        activePartIndex < build.parts.length &&
        build.getPartGroup(activePartIndex).count > 1);
    this.select(
      object ?? null,
      object ? this.getParents(path!) : [],
      shouldKeepPart ? activePartIndex : undefined,
    );
    if (this.main !== null && extraPaths.length > 0) {
      this.extraPaths = extraPaths;
      this.show();
    }
  }

  /**
   * Selects what was selected before the presentation reloaded. Objects only stay selected if
   * nothing's been added or removed next to them, since they could be different ones otherwise.
   * After undoing or redoing, the selected object could be somewhere else in its list.
   */
  restore(couldHaveMoved = false): void {
    const { extraPaths, main } = this;
    const { session } = this.editor;
    const object = main && session && getObjectAtPath(session.presentation, main.path);
    const siblings = main === null ? [] : this.getSiblings(this.getParents(main.path));
    const isSameObject =
      object !== null &&
      object.objectType === main?.object.objectType &&
      siblings.length === main.siblingCount;
    if (!isSameObject) {
      this.selectPaths([]);
      return;
    }
    // Undoing a change to the order of the objects puts the selected one somewhere else, which it
    // is if it's the only one that's still exactly how the selected one was
    const state = couldHaveMoved ? describeObject(main!.object) : null;
    const matches = siblings.filter((sibling) => describeObject(sibling) === state);
    if (
      couldHaveMoved &&
      state !== null &&
      describeObject(object) !== state &&
      matches.length === 1
    ) {
      this.selectPaths([getSiblingPath(main!.path, siblings.indexOf(matches[0]!))]);
      return;
    }
    this.selectPaths([main!.path, ...extraPaths]);
  }

  /** Selects the group around what's selected, or only the main object if there are several. */
  selectParent(): void {
    void this.editor.edits.run(() => {
      const parents = this.main?.parents ?? [];
      if (this.hasExtras) {
        this.select(this.main?.object ?? null, parents);
      } else {
        this.select(parents.at(-1) ?? null, parents.slice(0, -1));
      }
    });
  }

  /** Selects all of the slide's own objects, or all of the objects next to the selected one. */
  selectAll(): void {
    void this.editor.edits.run(() => {
      const { position, session, slide, source } = this.editor;
      if (session === null || slide === null) {
        return;
      }
      const parents = this.main?.parents ?? [];
      const objects = this.getSiblings(parents).filter(
        (object) => !this.isBackground(object) && session.hitTester.getBounds(object) !== null,
      );
      void source.loadInfos(...objects);
      this.selectPaths(
        objects.flatMap(
          (object) => getPathToObject(slide, position.slideIndex, [...parents, object]) ?? [],
        ),
      );
    });
  }

  /** Selects an object from something that could be from before the presentation reloaded. */
  choosePath(path: ObjectPath | null, isExtra = false): void {
    void this.editor.edits.run(() => {
      const { session } = this.editor;
      const object = path && session && getObjectAtPath(session.presentation, path);
      if (isExtra && object && this.isNextToMain(path)) {
        this.toggleExtra(object);
      } else {
        this.select(object, object ? this.getParents(path!) : []);
      }
    });
  }

  getObject(path: ObjectPath): SlideObject | null {
    const { session } = this.editor;
    return session && getObjectAtPath(session.presentation, path);
  }

  /** Returns where an object on this slide is. */
  getPath(object: SlideObject): ObjectPath | null {
    const { position, slide } = this.editor;
    const ancestry = slide && findAncestry(slide.objects, object);
    return slide && ancestry && getPathToObject(slide, position.slideIndex, ancestry);
  }

  getParents({ childIndices, slideIndex }: ObjectPath): SlideObject[] {
    const { session } = this.editor;
    return childIndices.slice(0, -1).flatMap((_, index) => {
      const path = { slideIndex, childIndices: childIndices.slice(0, index + 1) };
      return (session && getObjectAtPath(session.presentation, path)) ?? [];
    });
  }

  getSiblings(parents: SlideObject[]): SlideObject[] {
    const parent = parents.at(-1);
    return parent === undefined ? (this.editor.slide?.objects ?? []) : getObjectChildren(parent);
  }

  /** Returns the other objects that are selected along with the main one. */
  getExtras(): SelectedObject[] {
    const { main } = this;
    const { session } = this.editor;
    if (main === null || session === null) {
      return [];
    }
    return this.extraPaths.flatMap((path) => {
      const object = getObjectAtPath(session.presentation, path);
      return object === null || object === main.object
        ? []
        : [{ object, parents: main.parents, path, siblingCount: main.siblingCount }];
    });
  }

  /** Every object that's selected, starting with the main one. */
  getAll(): SelectedObject[] {
    return this.main === null ? [] : [this.main, ...this.getExtras()];
  }

  has(object: SlideObject | null | undefined): boolean {
    return this.getAll().some((selected) => selected.object === object);
  }

  /** Adds an object next to the selected one to the selection, or removes it if it's there. */
  toggleExtra(object: SlideObject): void {
    const { main } = this;
    const { position, slide, source } = this.editor;
    const path =
      main && slide && getPathToObject(slide, position.slideIndex, [...main.parents, object]);
    if (main === null || path === null) {
      return;
    }
    const isAtPath = (other: ObjectPath) => isSamePath(other, path);
    if (object === main.object) {
      // The next one becomes the main one
      const extras = this.getExtras();
      if (extras.length > 0) {
        this.selectPaths(extras.map((extra) => extra.path));
      }
      return;
    }
    if (this.extraPaths.some(isAtPath)) {
      this.extraPaths = this.extraPaths.filter((other) => !isAtPath(other));
    } else {
      this.extraPaths = [...this.extraPaths, path];
      void source.loadInfos(object).then(() => source.loadTraces(object));
    }
    this.show();
  }

  /** Whether something is in the same list as what's selected, so can be selected along with it. */
  isNextToMain({ childIndices, slideIndex }: ObjectPath): boolean {
    const path = this.main?.path;
    return (
      path?.slideIndex === slideIndex &&
      path.childIndices.slice(0, -1).join() === childIndices.slice(0, -1).join()
    );
  }

  /** Returns what's at a point, preferring objects next to the one that's selected. */
  pick(point: Point): { object: SlideObject; parents: SlideObject[] } | null {
    const { hitTester } = this.editor.session ?? {};
    const { slide } = this.editor;
    if (hitTester === undefined || slide === null || slide.source !== undefined) {
      return null;
    }
    const parents = this.main?.parents ?? [];
    for (let depth = parents.length; depth >= 0; depth--) {
      const parent = parents[depth - 1];
      const siblings =
        parent === undefined
          ? slide.objects.filter((object) => !this.isBackground(object))
          : getObjectChildren(parent);
      // Objects in 3D scenes aren't drawn on their own, so they're found in the scene instead
      const threeChild = pickThreeChild(this.editor, parents.slice(0, depth), point);
      const object = threeChild === undefined ? hitTester.pick(siblings, point) : threeChild;
      if (object !== null) {
        return { object, parents: parents.slice(0, depth) };
      }
    }
    return null;
  }

  /**
   * Whether an object comes entirely from a library, like a border that's on every slide. These can
   * only be selected from the list of objects, so that they don't get in the way.
   */
  isBackground(object: SlideObject): boolean {
    const locations = this.editor.source.getLocations(object);
    return (
      !this.editor.source.isEditingSharedCode &&
      object !== this.main?.object &&
      locations.length > 0 &&
      locations.every(({ library }) => library !== null)
    );
  }

  /** Returns the code that adds an object to its list, if it's possible to change. */
  findItem({ object, parents }: SelectedObject): FoundItem | null {
    const siblings = this.getSiblings(parents);
    return (
      this.editor.session &&
      findItem(this.editor.session.runtime, siblings, siblings.indexOf(object))
    );
  }

  private show(): void {
    this.editor.overlay.showSelection();
    void this.editor.propertiesPanel.update();
  }
}

/** Describes everything about an object, to tell whether another is the same, or null if it can't. */
function describeObject(object: SlideObject): string | null {
  try {
    return JSON.stringify(object);
  } catch {
    // Objects could have anything in them, even something that refers to itself
    return null;
  }
}
