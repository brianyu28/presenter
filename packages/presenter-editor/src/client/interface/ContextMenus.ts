import type { Editor } from "../editor";
import { ContextMenuItem, showContextMenu } from "./menu";

/** What's shown for right-clicks. */
export class ContextMenus {
  constructor(private readonly editor: Editor) {}

  /** Shows what can be done to what's under the pointer, selecting it if it isn't already. */
  showObjectMenu(event: MouseEvent): void {
    event.preventDefault();
    const { edits, pointing, selection, stage } = this.editor;
    if (pointing.isActive) {
      return;
    }
    void edits.run(() => {
      const picked = selection.pick(stage.getPoint(event));
      if (!selection.has(picked?.object)) {
        selection.select(picked?.object ?? null, picked?.parents);
      }
      showContextMenu(
        event,
        selection.main === null ? this.createSlideItems() : this.createObjectItems(),
      );
    });
  }

  /** Shows what can be done to a slide in the list. */
  showSlideMenu(index: number, event: MouseEvent): void {
    event.preventDefault();
    const { edits, navigation, position, slides } = this.editor;
    if (index !== position.slideIndex) {
      navigation.goTo(index);
    }
    void edits.run(() => {
      const canChange = slides.canChange(index);
      showContextMenu(event, [
        {
          label: "Duplicate slide",
          shortcut: "⌘D",
          onChoose: () => void slides.duplicate(),
          isEnabled: canChange,
        },
        { label: "Present from here", onChoose: () => navigation.present() },
        "separator",
        {
          label: "Remove slide",
          onChoose: () => void slides.remove(),
          isEnabled: canChange,
          isDestructive: true,
        },
      ]);
    });
  }

  private createSlideItems(): ContextMenuItem[] {
    const { selection } = this.editor;
    return [
      this.createPasteItem(),
      { label: "Select all", shortcut: "⌘A", onChoose: () => selection.selectAll() },
      ...this.createAskItems(),
    ];
  }

  private createObjectItems(): ContextMenuItem[] {
    const { objects, panel, selection } = this.editor;
    const { hasExtras, main } = selection;
    const canEdit = selection.getAll().every((selected) => selection.findItem(selected) !== null);
    const createReorderItem = (
      label: string,
      direction: 1 | -1,
      isAll: boolean,
    ): ContextMenuItem => ({
      label,
      onChoose: () => void objects.reorder(direction, isAll),
      isEnabled: !hasExtras && objects.canReorder(direction),
    });
    return [
      {
        label: "Cut",
        shortcut: "⌘X",
        onChoose: () => void objects.copy(true),
        isEnabled: canEdit,
      },
      { label: "Copy", shortcut: "⌘C", onChoose: () => void objects.copy(), isEnabled: canEdit },
      this.createPasteItem(),
      {
        label: "Duplicate",
        shortcut: "⌘D",
        onChoose: () => void objects.duplicate(),
        isEnabled: canEdit,
      },
      "separator",
      hasExtras
        ? { label: "Group", shortcut: "⌘G", onChoose: () => void objects.group() }
        : {
            label: "Ungroup",
            shortcut: "⇧⌘G",
            onChoose: () => void objects.ungroup(),
            isEnabled: main?.object.objectType === "Group" && canEdit,
          },
      createReorderItem("Bring to front", 1, true),
      createReorderItem("Bring forward", 1, false),
      createReorderItem("Send backward", -1, false),
      createReorderItem("Send to back", -1, true),
      {
        label: "Rename…",
        onChoose: () => void panel.focusName(),
        isEnabled: canEdit && !hasExtras,
      },
      ...this.createAskItems(),
      "separator",
      {
        label: "Remove",
        shortcut: "⌫",
        onChoose: () => void objects.remove(),
        isEnabled: canEdit,
        isDestructive: true,
      },
    ];
  }

  private createPasteItem(): ContextMenuItem {
    const { objects } = this.editor;
    return {
      label: "Paste",
      shortcut: "⌘V",
      onChoose: () => void objects.paste(),
      isEnabled: objects.canPaste,
    };
  }

  private createAskItems(): ContextMenuItem[] {
    const { agents } = this.editor;
    const item: ContextMenuItem = {
      label: "Ask for a change…",
      shortcut: "/",
      onChoose: () => agents.startPrompt(""),
    };
    return agents.current === undefined ? [] : ["separator", item];
  }
}
