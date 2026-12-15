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
    // Clicks on the backdrop are outside of it
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) {
        dialog.close("");
      }
    });
    document.body.append(dialog);
    dialog.showModal();
    confirm.focus();
  });
}
