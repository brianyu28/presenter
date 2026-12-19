import { createElement } from "./dom";

export interface ConfirmOptions {
  readonly title: string;
  readonly message: string;
  /** What the button that goes ahead says, like "Ungroup" */
  readonly action: string;
  /** Whether going ahead removes something, which makes its button red */
  readonly isDestructive?: boolean;
}

/** Asks before doing something, in a dialog that looks like the rest of the editor. */
export function confirmAction({
  action,
  isDestructive = false,
  message,
  title,
}: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const cancel = createElement("button", { onclick: () => dialog.close("") }, ["Cancel"]);
    const confirm = createElement(
      "button",
      {
        className: isDestructive ? "destructive" : "primary",
        onclick: () => dialog.close("confirm"),
      },
      [action],
    );
    const dialog = createElement("dialog", { className: "confirm-dialog" }, [
      createElement("h2", {}, [title]),
      createElement("p", {}, [message]),
      createElement("div", { className: "confirm-actions" }, [cancel, confirm]),
    ]);
    dialog.addEventListener("close", () => {
      resolve(dialog.returnValue === "confirm");
      dialog.remove();
    });
    closeOnBackdrop(dialog, () => dialog.close(""));
    document.body.append(dialog);
    dialog.showModal();
    confirm.focus();
  });
}

/**
 * Closes a dialog when the backdrop around it is clicked. Its own padding is part of it, and so is a
 * drag that starts inside it, like one that selects text, even if it ends outside.
 */
export function closeOnBackdrop(
  dialog: HTMLDialogElement,
  close: () => void = () => dialog.close(),
): void {
  let isFromOutside = false;
  dialog.addEventListener("pointerdown", (event) => {
    const { bottom, left, right, top } = dialog.getBoundingClientRect();
    const { clientX: x, clientY: y } = event;
    isFromOutside = event.target === dialog && (x < left || x > right || y < top || y > bottom);
  });
  dialog.addEventListener("click", (event) => {
    if (isFromOutside && event.target === dialog) {
      close();
    }
    isFromOutside = false;
  });
}
