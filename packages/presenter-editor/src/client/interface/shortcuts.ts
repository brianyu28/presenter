import { createElement } from "./dom";

interface ShortcutOptions {
  readonly sendKey: "enter" | "shift+enter";
  /** Whether there's an agent to ask for changes, which the prompt box needs */
  readonly hasAgent: boolean;
  /** Whether the presentation has audio, which makes it a video */
  readonly isVideo: boolean;
}

/**
 * The keyboard shortcuts, by what they're for. Keys are written in brackets, like `[G]`, and the
 * rest is plain text.
 */
function getShortcuts({
  hasAgent,
  isVideo,
  sendKey,
}: ShortcutOptions): [string, [string, string][]][] {
  const [send, newLine] = sendKey === "enter" ? ["Enter", "⇧Enter"] : ["⇧Enter", "Enter"];
  return [
    ...(isVideo
      ? ([
          [
            "Video",
            [
              ["[Space]", "Play or pause, or play the part of the slide that’s chosen"],
              ["[R]", "Play this slide from its start"],
              ["Drag across the audio", "Choose part of the slide, or drag its edges to change it"],
              ["[Escape]", "Stop choosing part of the slide"],
              ["Click a diamond", "Select the animation that starts or ends there"],
              ["Pinch, or scroll with [⌘], on the timeline", "Zoom the timeline in or out"],
              ["[Home] or [Return]", "Go to the start of the slide"],
              ["[M]", "Add a marker, or remove the one at the playhead"],
              ["[,] [.]", "Previous or next marker"],
              ["Hold [⌥] while dragging a slide’s end", "Keep the slides after it in place"],
            ],
          ],
        ] as [string, [string, string][]][])
      : []),
    [
      "Slides and builds",
      [
        [isVideo ? "[→]" : "[Space] or [→]", "Next build"],
        ["[←]", "Previous build"],
        ...(isVideo ? [] : ([["[R]", "Play this build again"]] as [string, string][])),
        ["[`]", "See all slides"],
        ["[G] number [Enter]", "Go to…"],
        ["[⌘D]", "Duplicate the slide, if nothing is selected"],
      ],
    ],
    [
      "Objects",
      [
        ["[⌘A]", "Select everything on the slide"],
        ["[Escape]", "Select the group around this"],
        ["[Arrows] [⇧Arrows]", "Move"],
        ["[⌘C] [⌘X] [⌘V]", "Copy, cut, and paste"],
        ["[⌘D]", "Duplicate"],
        ["[⌘G] [⇧⌘G]", "Group and ungroup"],
        ["[⌘]] [⌘[]", "Bring forward, send backward"],
        ["[⇧⌘]] [⇧⌘[]", "Bring to front, send to back"],
        ["[K]", "Animate a change to it in this build"],
        ["[Delete]", "Remove"],
        ["[⌘] [B], [⌘] [I] while editing text", "Bold, italic"],
        ["Hold [⌥] while dragging", "Duplicate"],
        ["Hold [⌘] while dragging", "Don’t snap"],
        ["Hold [⌥] while resizing", "Resize from the center"],
        ["Drag where there’s nothing", "Select what’s in a box"],
      ],
    ],
    [
      "View",
      [
        ["[[]", "Slides"],
        ["[A]", "Animations"],
        ...(hasAgent
          ? ([
              ["[P]", "Prompt box"],
              ["[/]", "Type in the prompt box"],
            ] as [string, string][])
          : []),
        ["[]]", "Side panel"],
        ["[1] [2] [3]", "Code, properties, or prompts"],
        ["[⌘+] [⌘−] [⌘0]", "Zoom in, out, or to fit"],
        ["[⌘,]", "Settings"],
        ["[?]", "These shortcuts"],
      ],
    ],
    [
      "Editing",
      [
        ["[⌘Z] [⇧⌘Z]", "Undo and redo"],
        ["[⌘S]", "Save code straight away"],
        ...(hasAgent
          ? ([
              [`[${send}]`, "Send a prompt"],
              [`[${newLine}]`, "New line in a prompt"],
            ] as [string, string][])
          : []),
      ],
    ],
  ];
}

/** Returns keys written like `Hold [⌘] while dragging`, with each key in a box. */
function createKeys(text: string): (HTMLElement | string)[] {
  // A bracket can be a key of its own, like `[[]` or `[⌘]]`
  return [...text.matchAll(/\[(.[^\]]*\]?)\]|([^[]+)/g)].map(([, key, plain]) =>
    key === undefined ? plain! : createElement("kbd", {}, [key]),
  );
}

/** Creates the dialog of shortcuts, which shows the right keys for the settings when it opens. */
export function createShortcutsDialog(getOptions: () => ShortcutOptions): {
  element: HTMLDialogElement;
  open(): void;
} {
  const sections = createElement("div", { className: "shortcut-sections" });
  const dialog = createElement(
    "dialog",
    {
      className: "shortcuts",
      ariaLabel: "Keyboard shortcuts",
      // Clicks on the dialog itself, rather than its contents, are outside of it
      onclick: (event) => {
        if (event.target === dialog) {
          dialog.close();
        }
      },
    },
    [
      createElement("div", { className: "settings-header" }, [
        createElement("h2", {}, ["Keyboard shortcuts"]),
        createElement("span", { className: "spacer" }),
        createElement("button", { onclick: () => dialog.close() }, ["Done"]),
      ]),
      sections,
    ],
  );
  return {
    element: dialog,
    open: () => {
      sections.replaceChildren(
        ...getShortcuts(getOptions()).map(([section, shortcuts]) =>
          createElement("section", {}, [
            createElement("h3", {}, [section]),
            createElement(
              "dl",
              {},
              shortcuts.flatMap(([keys, description]) => [
                createElement("dt", {}, [description]),
                createElement("dd", {}, createKeys(keys)),
              ]),
            ),
          ]),
        ),
      );
      dialog.showModal();
    },
  };
}
