import type { ComponentCall, ComponentOption, SiteId } from "../../shared/protocol";
import { api } from "../api";
import type { Editor } from "../editor";
import { createElement } from "../interface/dom";
import { createOptionInput } from "./optionInput";
import { createCodeHint } from "./panelParts";

interface OptionListProps {
  readonly call: ComponentCall;
  /** Returns what the call created, which is a different object after each reload */
  readonly getOwner: () => object | null | undefined;
  /** What the options are for, to show in headings */
  readonly heading: string;
  /** Returns an option's place among the ones that always show, or null to hide it at first */
  readonly getOrder: (option: ComponentOption) => number | null;
}

/** Shows the options that components were created with, to change them. */
export class ComponentOptions {
  constructor(private readonly editor: Editor) {}

  /** Lists a component's options, with the ones that aren't likely to be needed at the end. */
  createSections({ call, getOrder, getOwner, heading }: OptionListProps): HTMLElement[] {
    const getSite = this.trackSite(call.site, getOwner);
    const isPresentation = getOwner() === this.editor.session?.presentation;
    const createRows = (options: ComponentOption[]) =>
      createElement(
        "dl",
        {},
        options.flatMap((option) => this.createRow(call.site, getSite, option, isPresentation)),
      );
    const options = call.options.filter(({ text, type }) => type.kind !== "other" || text !== null);
    if (options.length === 0) {
      return [];
    }
    const mainOptions = options
      .filter((option) => getOrder(option) !== null)
      .sort((a, b) => getOrder(a)! - getOrder(b)!);
    const otherOptions = options.filter((option) => !mainOptions.includes(option));
    return [
      createElement("section", { className: "group" }, [
        createElement("h3", {}, [heading]),
        createRows(mainOptions),
        otherOptions.length > 0 &&
          createElement("details", { className: "more", open: mainOptions.length === 0 }, [
            createElement("summary", {}, [
              `More ${heading === "Slide" ? "slide options" : heading}`,
            ]),
            createRows(otherOptions),
          ]),
      ]),
    ];
  }

  /**
   * Returns a function that finds a call again, since it has a different ID after its file changes,
   * which can be before something that was typed here is saved.
   */
  private trackSite(site: SiteId, getOwner: OptionListProps["getOwner"]): () => SiteId {
    const getFrames = () => {
      const owner = getOwner();
      return (owner && this.editor.session?.runtime.framesByObject.get(owner)) || [];
    };
    const index = getFrames().findIndex((frame) => frame.site === site);
    return () => getFrames()[index]?.site ?? site;
  }

  private createRow(
    site: SiteId,
    getSite: () => SiteId,
    option: ComponentOption,
    isPresentation: boolean,
  ): HTMLElement[] {
    const { defaultText, description, name, path, text, type, value } = option;
    const input = createOptionInput(
      option,
      (newValue) => {
        const change = () => this.change(getSite(), option, newValue);
        void this.editor.edits.run(change, { key: `option ${path.join(".")}` });
      },
      () => this.editor.styles.getColors(),
      isPresentation,
    );
    input?.setAttribute("aria-label", name);
    const label = getOptionLabel(name);
    if (type.kind === "list" && input !== null) {
      // A table needs the whole width
      return [
        createElement("dt", { className: "wide", title: description || name }, [label]),
        createElement("dd", { className: "wide" }, [input]),
      ];
    }
    const hasHint = text !== null && (input === null || value === null || type.kind === "other");
    return [
      createElement("dt", { title: description || name }, [label]),
      createElement("dd", { title: defaultText === null ? "" : `Default: ${defaultText}` }, [
        input,
        hasHint && createCodeHint(text, this.editor.source.infos.get(site)),
      ]),
    ];
  }

  private async change(
    site: SiteId,
    { path, text, value }: ComponentOption,
    newValue: Parameters<typeof api.setOption>[0]["value"],
  ): Promise<void> {
    const { edits, messages, session } = this.editor;
    const copyCount = session!.runtime.callCounts.get(site) ?? 1;
    const didSucceed = await edits.send(() => api.setOption({ site, path, value: newValue }), {
      // Only the component knows what its options do, so this can only check that it still works
      isCorrect: () => true,
    });
    if (didSucceed && copyCount > 1) {
      messages.showNote(`Changed all ${copyCount} copies.`);
    } else if (didSucceed && text !== null && value === null && !/^[\w$.]+$/.test(text)) {
      messages.showNote(`Replaced “${text}” with a fixed value.`);
    }
  }
}

/** Writes an option's name as a label, like "Font size" for `fontSize`. */
function getOptionLabel(name: string): string {
  const words = name
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
