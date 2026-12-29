import type { Slide, SlideObject } from "presenter";

import type { ComponentCall, ComponentOption } from "../../shared/protocol";
import { api } from "../api";
import type { Editor } from "../editor";
import { createElement, isEnter } from "../interface/dom";
import type { FoundItem } from "../session/lists";
import type { SelectedObject } from "../session/Selection";
import { ComponentOptions } from "./ComponentOptions";
import { LayersList } from "./LayersList";
import { ObjectProperties } from "./ObjectProperties";
import {
  createActions,
  createIconButton,
  createLocationButton,
  createTitle,
  IconAction,
} from "./panelParts";
import { replaceContents } from "./replaceContents";
import { createThreeOutline } from "../three/threeOutline";

/** Options that components use for all of their object's own properties at once. */
const OBJECT_OPTIONS = new Set(["props", "groupProps", "gridProps"]);
/** The most options that a component can have without hiding the ones that aren't set. */
const MAX_SHORT_OPTION_COUNT = 8;
/** Slide options to show first. The rest are rarely used. */
const MAIN_SLIDE_OPTIONS = ["title", "notes", "backgroundColor", "transition"];
/** The presentation's own options that can be changed */
const PRESENTATION_OPTIONS = ["title", "backgroundColor", "transition"];
const PRESENTATION_HEADING = "Presentation options";

/** How often to check whether something that's being loaded is in the panel, in milliseconds */
const POLL_DELAY = 100;
const MAX_POLL_COUNT = 10;

/** Shows what can be changed about what's selected. */
export class PropertiesPanel {
  readonly element = createElement("div", { className: "properties" });
  readonly options: ComponentOptions;
  private readonly properties: ObjectProperties;
  private readonly layers: LayersList;
  /** How many times this has started to update, to stop when there's a newer one */
  private updateCount = 0;
  /** Whether there's something in a field that hasn't been saved yet */
  private hasDraft = false;
  /** Whether there's something newer to show once a draft is finished */
  private isOutdated = false;

  constructor(private readonly editor: Editor) {
    this.options = new ComponentOptions(editor);
    this.properties = new ObjectProperties(editor);
    this.layers = new LayersList(editor);
    this.element.addEventListener("input", () => (this.hasDraft = true));
    this.element.addEventListener("change", () => this.finishDraft());
    this.element.addEventListener("focusout", () => this.finishDraft());
  }

  /** Shows what's selected now, unless something is being typed or is about to change again. */
  async update(): Promise<void> {
    const updateIndex = ++this.updateCount;
    const { animationControls, build, dragging, overlay, preview, selection, session } =
      this.editor;
    const { header, sidePanel, slide, source } = this.editor;
    const { main } = selection;
    const isCurrent = () =>
      updateIndex === this.updateCount &&
      this.editor.session === session &&
      // Properties only match the code when nothing's being changed
      !dragging.hasMoved &&
      !preview.isShowing;
    if (session === null || slide === null || !isCurrent()) {
      return;
    }

    await source.loadInfos(...this.layers.getObjects(), ...(main?.parents ?? []));
    if (!isCurrent()) {
      return;
    }
    // Which animations can be changed is only known once there's information about them
    build.activePartIndex ??= build.getPartIndex(main?.object ?? null);
    animationControls.updateTimeline();
    const slideCall = await source.loadSlideTarget(slide);
    if (main !== null) {
      await source.loadSources([main.object]);
      if (isCurrent() && !dragging.isActive) {
        overlay.showSelection();
      }
    }
    if (!isCurrent()) {
      return;
    }
    const hasLibrary = [...source.infos.values()].some(({ library }) => library !== null);
    header.setSharedCodeShown(hasLibrary || source.isEditingSharedCode);
    sidePanel.showCode(main === null ? slideCall : source.getLocation(main.object));

    const contents = selection.hasExtras
      ? this.createMultipleContents()
      : main === null
        ? await this.createSlideContents()
        : await this.createObjectContents(main);
    if (!isCurrent()) {
      return;
    }
    this.isOutdated = this.hasDraft;
    if (!this.hasDraft) {
      replaceContents(this.element, contents);
    }
  }

  private finishDraft(): void {
    this.hasDraft = false;
    if (this.isOutdated) {
      this.isOutdated = false;
      void this.update();
    }
  }

  /** Keeps the panel from being used, like while an agent is changing the code. */
  setLocked(isLocked: boolean): void {
    this.element.inert = isLocked;
  }

  // Going to parts of the panel

  /** Goes to the selected object's name, to change it. */
  async focusName(): Promise<void> {
    this.editor.sidePanel.showTab("properties", true);
    const input = await this.waitFor(() =>
      this.element.querySelector<HTMLInputElement>(".name-field:not([hidden]) input"),
    );
    if (input === null) {
      this.editor.messages.showNote(
        "This object isn’t kept in a variable of its own, so it doesn’t have a name.",
      );
    }
    input?.focus();
    input?.select();
  }

  /** Goes to the presentation's own options, which are below the current slide's. */
  async focusPresentation(): Promise<void> {
    this.editor.selection.choosePath(null);
    this.editor.sidePanel.showTab("properties", true);
    const heading = await this.waitFor(
      () =>
        [...this.element.querySelectorAll("h3")].find(
          ({ textContent }) => textContent === PRESENTATION_HEADING,
        ) ?? null,
    );
    heading?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /** Waits for part of the panel that could still be loading. */
  private async waitFor<T>(find: () => T | null): Promise<T | null> {
    for (let count = 0; count < MAX_POLL_COUNT; count++) {
      const found = find();
      if (found !== null) {
        return found;
      }
      await new Promise((resolve) => window.setTimeout(resolve, POLL_DELAY));
    }
    return null;
  }

  // Contents

  private async createSlideContents(): Promise<HTMLElement[]> {
    const { animationControls, position, slideEdits, source } = this.editor;
    const slide = this.editor.slide!;
    if (slide.source !== undefined) {
      return this.createSourceContents(slide.title, slide.source);
    }
    const { presentation } = this.editor.session!;
    const slideCall = await source.loadSlideTarget(slide);
    // A template's own call to `extendSlide` only passes along what's given to the template
    const slideCalls = (await source.loadSlideCalls(slide)).filter(
      ({ callee, id }) => callee !== "extendSlide" || id === slideCall?.id,
    );
    const calls = await source.loadComponentCalls(slideCalls);
    const presentationCalls = await source.loadComponentCalls(
      (await source.loadSlideCalls(presentation)).slice(0, 1),
    );
    const canChange = slideEdits.canChange(position.slideIndex);

    const getOrder = (call: ComponentCall, hasHeading: boolean) => (option: ComponentOption) => {
      // A slide's main options are in the same order, whatever order they're in the code
      const index = MAIN_SLIDE_OPTIONS.indexOf(option.name);
      const isSetElsewhere = call.options.some(
        ({ name, path }) => name === option.name && path !== option.path,
      );
      const isMain = option.text !== null || (index !== -1 && !isSetElsewhere);
      if (!isMain && !(hasHeading && isShort(call.options))) {
        return null;
      }
      return hasHeading || index === -1 ? MAIN_SLIDE_OPTIONS.length : index;
    };
    const hasHeading = calls.length > 1;
    return [
      ...(await animationControls.createSection()),
      createTitle(slide.title || "Untitled", [
        {
          icon: "copy",
          title: "Duplicate this slide (⌘D)",
          onClick: () => void slideEdits.duplicate(),
          isEnabled: canChange,
        },
        {
          icon: "trash",
          title: "Remove this slide",
          onClick: () => void slideEdits.remove(),
          isEnabled: canChange,
        },
      ]),
      ...(slideCall === undefined ? [] : [createLocationButton(slideCall)]),
      ...calls.toReversed().flatMap((call) =>
        this.options.createSections({
          call,
          getOwner: () => this.editor.slide,
          heading: hasHeading ? `${call.name} options` : "Slide",
          getOrder: getOrder(call, hasHeading),
        }),
      ),
      this.layers.create(),
      ...presentationCalls.flatMap((call) =>
        this.options.createSections({
          call: {
            ...call,
            options: call.options.filter(({ name }) => PRESENTATION_OPTIONS.includes(name)),
          },
          getOwner: () => this.editor.session?.presentation,
          heading: PRESENTATION_HEADING,
          getOrder: () => 0,
        }),
      ),
    ];
  }

  /** Shows where a slide is written, for one that isn't in code and so can't be changed here. */
  private createSourceContents(
    title: string,
    { file, line }: NonNullable<Slide["source"]>,
  ): HTMLElement[] {
    const open = () => void api.openInEditor({ file, line, column: 1 });
    return [
      createTitle(title || "Untitled", []),
      createElement("section", { className: "group" }, [
        createElement("p", { className: "hint-text" }, [
          `This slide is written in ${file}, on line ${line}. Change it there to update it here.`,
        ]),
        createActions([{ label: "Open Markdown", title: "Open in code editor", onClick: open }]),
      ]),
    ];
  }

  private async createObjectContents(selected: SelectedObject): Promise<HTMLElement[]> {
    const { animationControls, selection, source } = this.editor;
    const { object, path } = selected;
    const calls = await source.loadComponentCalls(source.getComponentLocations(object));
    const location = source.getLocation(object);
    const found = selection.findItem(selected);
    return [
      this.createBreadcrumbs(selected),
      ...(await animationControls.createSection()),
      createTitle(source.getLabel(object), this.getObjectActions(selected, found)),
      ...(location === undefined ? [] : [createLocationButton(location)]),
      await this.createNameField(found),
      // What's in a 3D scene or model comes first, to go straight to any of it
      ...createThreeOutline(this.editor, selected),
      ...calls.flatMap((call) => {
        // Anything that's also a property of the object is listed with the rest of them
        const options = call.options.filter((option) => !isProperty(object, option));
        return this.options.createSections({
          call: { ...call, options },
          getOwner: () => selection.getObject(path),
          heading: `${call.name} options`,
          getOrder: ({ isRequired, text }) =>
            isShort(options) || isRequired || text !== null ? 0 : null,
        });
      }),
      ...this.properties.createSections(object),
      this.layers.create(),
    ];
  }

  /** Shows what can be done with several objects at once. */
  private createMultipleContents(): HTMLElement[] {
    const { objectEdits, propertyEdits, selection } = this.editor;
    const { length } = selection.getAll();
    const createRow = (...groups: IconAction[][]) =>
      createElement(
        "div",
        { className: "button-row" },
        groups
          .flatMap((actions) => [
            createElement("span", { className: "separator" }),
            ...actions.map(createIconButton),
          ])
          .slice(1),
      );
    const align = (
      edge: Parameters<typeof propertyEdits.align>[0],
      icon: IconAction["icon"],
      title: string,
    ): IconAction => ({ icon, title, onClick: () => void propertyEdits.align(edge) });
    const distribute = (axis: "x" | "y", icon: IconAction["icon"], title: string): IconAction => ({
      icon,
      title,
      onClick: () => void propertyEdits.distribute(axis),
      isEnabled: length > 2,
    });
    return [
      createTitle(`${length} objects`, [
        { icon: "group", title: "Group (⌘G)", onClick: () => void objectEdits.group() },
        { icon: "copy", title: "Duplicate (⌘D)", onClick: () => void objectEdits.duplicate() },
        { icon: "trash", title: "Remove (Delete)", onClick: () => void objectEdits.remove() },
      ]),
      createElement("p", { className: "hint-text" }, [
        "Drag any of them to move them all. Shift-click to add or remove objects.",
      ]),
      createElement("section", { className: "group" }, [
        createElement("h3", {}, ["Align"]),
        createRow(
          [
            align("left", "alignLeft", "Align left edges"),
            align("center", "alignCenter", "Align centers"),
            align("right", "alignRight", "Align right edges"),
          ],
          [
            align("top", "alignTop", "Align top edges"),
            align("middle", "alignMiddle", "Align middles"),
            align("bottom", "alignBottom", "Align bottom edges"),
          ],
        ),
        createElement("h3", {}, ["Distribute"]),
        createRow([
          distribute("x", "distributeX", "Space out evenly from left to right"),
          distribute("y", "distributeY", "Space out evenly from top to bottom"),
        ]),
      ]),
      this.layers.create(),
    ];
  }

  /** Shows what the selected object is in, starting with the slide. */
  private createBreadcrumbs({ parents, path }: SelectedObject): HTMLElement {
    const { selection, source } = this.editor;
    return createElement("nav", {}, [
      createElement("button", { onclick: () => selection.choosePath(null) }, ["Slide"]),
      ...parents.map((parent, index) => {
        const parentPath = { ...path, childIndices: path.childIndices.slice(0, index + 1) };
        return createElement("button", { onclick: () => selection.choosePath(parentPath) }, [
          source.getLabel(parent),
        ]);
      }),
    ]);
  }

  private getObjectActions({ object }: SelectedObject, found: FoundItem | null): IconAction[] {
    const { objectEdits } = this.editor;
    const ungroup: IconAction = {
      icon: "ungroup",
      title: "Ungroup (⇧⌘G)",
      onClick: () => void objectEdits.ungroup(),
      isEnabled: found?.count === 1,
    };
    return [
      {
        icon: "copy",
        title: "Duplicate (⌘D)",
        onClick: () => void objectEdits.duplicate(),
        isEnabled: found?.count === 1,
      },
      ...(object.objectType === "Group" ? [ungroup] : []),
      {
        icon: "forward",
        title: "Bring forward, in front of the next object",
        onClick: () => void objectEdits.reorder(1),
        isEnabled: objectEdits.canReorder(1),
      },
      {
        icon: "backward",
        title: "Send backward, behind the previous object",
        onClick: () => void objectEdits.reorder(-1),
        isEnabled: objectEdits.canReorder(-1),
      },
      {
        icon: "trash",
        title:
          found !== null && found.count > 1
            ? `Remove all ${found.count} (Delete)`
            : "Remove (Delete)",
        onClick: () => void objectEdits.remove(),
        isEnabled: found !== null,
      },
    ];
  }

  /** Shows the name of the variable that the object is kept in, to rename it, if it has one. */
  private async createNameField(found: FoundItem | null): Promise<HTMLElement> {
    const field = createElement("label", { className: "name-field", hidden: true });
    if (found === null || found.count > 1 || found.listCount > 1) {
      return field;
    }
    const name = await this.editor.source.getItemName(found.item).catch(() => null);
    if (name === null) {
      return field;
    }
    const input = createElement("input", {
      value: name,
      spellcheck: false,
      autocomplete: "off",
      ariaLabel: "Name",
      title: "The name of this object’s variable, which changes everywhere in its file",
      onchange: () => void this.editor.objectEdits.rename(input.value.trim()),
      onkeydown: (event) => {
        if (isEnter(event)) {
          input.blur();
        } else if (event.key === "Escape") {
          input.value = name;
          input.blur();
        }
      },
    });
    field.append(createElement("span", {}, ["Name"]), input);
    field.hidden = false;
    return field;
  }
}

/** Whether there are few enough options to show all of them. */
function isShort(options: ComponentOption[]): boolean {
  return (
    options.filter(({ text, type }) => type.kind !== "other" || text !== null).length <=
    MAX_SHORT_OPTION_COUNT
  );
}

/** Whether a component's option is only there to set one of its object's own properties. */
function isProperty(object: SlideObject, { name, path, type }: ComponentOption): boolean {
  const isContent = object.objectType === "Text" && path.length === 1 && type.kind === "text";
  return name in object || isContent || OBJECT_OPTIONS.has(name);
}
