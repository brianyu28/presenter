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
    const { edits, navigation, position, slideEdits } = this.editor;
    if (index !== position.slideIndex) {
      navigation.goTo(index);
    }
    void edits.run(() => {
      const canChange = slideEdits.canChange(index);
      showContextMenu(event, [
        {
          label: "Duplicate slide",
          shortcut: "⌘D",
          onChoose: () => void slideEdits.duplicate(),
          isEnabled: canChange,
        },
        { label: "Present from here", onChoose: () => navigation.present() },
        "separator",
        {
          label: "Remove slide",
          onChoose: () => void slideEdits.remove(),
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
    const { objectEdits, propertiesPanel, selection } = this.editor;
    const { hasExtras, main } = selection;
    const canEdit = selection.getAll().every((selected) => selection.findItem(selected) !== null);
    const createReorderItem = (
      label: string,
      direction: 1 | -1,
      isAll: boolean,
    ): ContextMenuItem => ({
      label,
      shortcut: `${isAll ? "⇧" : ""}⌘${direction === 1 ? "]" : "["}`,
      onChoose: () => void objectEdits.reorder(direction, isAll),
      isEnabled: !hasExtras && objectEdits.canReorder(direction),
    });
    return [
      {
        label: "Cut",
        shortcut: "⌘X",
        onChoose: () => void objectEdits.copy(true),
        isEnabled: canEdit,
      },
      {
        label: "Copy",
        shortcut: "⌘C",
        onChoose: () => void objectEdits.copy(),
        isEnabled: canEdit,
      },
      this.createPasteItem(),
      {
        label: "Duplicate",
        shortcut: "⌘D",
        onChoose: () => void objectEdits.duplicate(),
        isEnabled: canEdit,
      },
      "separator",
      hasExtras
        ? { label: "Group", shortcut: "⌘G", onChoose: () => void objectEdits.group() }
        : {
            label: "Ungroup",
            shortcut: "⇧⌘G",
            onChoose: () => void objectEdits.ungroup(),
            isEnabled: main?.object.objectType === "Group" && canEdit,
          },
      createReorderItem("Bring to front", 1, true),
      createReorderItem("Bring forward", 1, false),
      createReorderItem("Send backward", -1, false),
      createReorderItem("Send to back", -1, true),
      {
        label: "Rename…",
        onChoose: () => void propertiesPanel.focusName(),
        isEnabled: canEdit && !hasExtras,
      },
      ...this.createAskItems(),
      "separator",
      {
        label: "Remove",
        shortcut: "⌫",
        onChoose: () => void objectEdits.remove(),
        isEnabled: canEdit,
        isDestructive: true,
      },
    ];
  }

  private createPasteItem(): ContextMenuItem {
    const { objectEdits } = this.editor;
    return {
      label: "Paste",
      shortcut: "⌘V",
      onChoose: () => void objectEdits.paste(),
      isEnabled: objectEdits.canPaste,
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
