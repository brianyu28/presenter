import { AgentInfo, AgentModel, Attachment } from "../../shared/protocol";
import { AgentSettings, DEFAULT_CHOICE, Settings } from "../../shared/settings";
import { createElement } from "../interface/dom";
import { createIcon } from "../interface/icons";
import { addMenu } from "../interface/menu";

/** The kinds of images that agents can see */
const IMAGE_TYPES: readonly string[] = ["image/png", "image/jpeg", "image/gif", "image/webp"];
/** The largest image that can be added, in bytes, which is about what agents take */
const MAX_IMAGE_SIZE = 5_000_000;
const MAX_ATTACHMENTS = 4;

interface ComposerProps {
  readonly onSend: (prompt: string, attachments: Attachment[]) => void;
  /** Starts or stops pointing to part of the slide */
  readonly onPoint: () => void;
  readonly onClearArea: () => void;
  readonly onError: (message: string) => void;
  readonly onStop: () => void;
  readonly onChangeSettings: (changes: Partial<AgentSettings>) => void;
}

interface ComposerState {
  readonly agent: AgentInfo;
  readonly settings: AgentSettings;
  readonly sendKey: Settings["sendKey"];
  /** Whether this continues a conversation */
  readonly isReply: boolean;
  /** Whether an agent is working, in any conversation, which only one can at a time */
  readonly isRunning: boolean;
  /** Whether this box's button stops the agent that's working */
  readonly canStop: boolean;
  /** Describes the part of the slide that's pointed to, if any */
  readonly area: string | null;
  readonly isPointing: boolean;
}

/** Where to write a message to an agent, and choose how it answers. */
export class Composer {
  private state: ComposerState | null = null;
  private attachments: (Attachment & { url: string })[] = [];

  private readonly input = createElement("textarea", {
    rows: 1,
    oninput: () => this.updateInput(),
    onkeydown: (event) => {
      // Enter also chooses a word when typing in some languages
      if (event.key === "Enter" && !event.isComposing && event.altKey) {
        // Option-Enter always starts a new line, whichever key sends
        event.preventDefault();
        document.execCommand("insertText", false, "\n");
      } else if (event.key === "Enter" && !event.isComposing) {
        if (event.shiftKey === (this.state?.sendKey === "shift+enter")) {
          event.preventDefault();
          this.send();
        }
      } else if (event.key === "Escape") {
        this.input.blur();
      }
    },
    onpaste: (event) => {
      const files = [...(event.clipboardData?.files ?? [])].filter(({ type }) =>
        type.startsWith("image/"),
      );
      if (files.length > 0) {
        event.preventDefault();
        void this.addFiles(files);
      }
    },
  });
  private readonly chips = createElement("div", { className: "composer-chips", hidden: true });
  private readonly pointButton = createElement(
    "button",
    {
      className: "icon-button",
      title: "Point to part of the slide, by dragging a box around it",
      ariaLabel: "Point to part of the slide",
      onclick: () => this.props.onPoint(),
    },
    [createIcon("target")],
  );
  /** Says which model and effort level are chosen, and opens the menu to change them */
  private readonly modelButton = createElement("button", { className: "model-button" });
  private readonly modelMenu = createElement("div", { className: "model-menu" });
  private readonly sendButton = createElement("button", {
    className: "primary",
    onclick: () => (this.isStoppable ? this.props.onStop() : this.send()),
  });

  readonly element = createElement(
    "div",
    {
      className: "composer",
      hidden: true,
      ondragover: (event) => {
        if (event.dataTransfer?.types.includes("Files")) {
          event.preventDefault();
          this.element.classList.add("dropping");
        }
      },
      ondragleave: () => this.element.classList.remove("dropping"),
      ondrop: (event) => {
        this.element.classList.remove("dropping");
        if (event.dataTransfer?.files.length) {
          event.preventDefault();
          void this.addFiles([...event.dataTransfer.files]);
        }
      },
    },
    [
      this.chips,
      this.input,
      createElement("div", { className: "composer-options" }, [
        this.pointButton,
        this.modelButton,
        this.modelMenu,
        createElement("span", { className: "spacer" }),
        this.sendButton,
      ]),
    ],
  );

  constructor(private readonly props: ComposerProps) {
    addMenu(this.modelButton, this.modelMenu, () => this.updateModelMenu());
  }

  update(state: ComposerState): void {
    this.state = state;
    const { agent, canStop, isReply, isRunning, sendKey } = state;
    const placeholder = isReply ? `Reply to ${agent.name}…` : "Describe a change…";
    // Only one conversation can change the code at a time, so nothing can be sent until it's done
    this.input.disabled = isRunning;
    this.input.placeholder = !isRunning
      ? placeholder
      : canStop
        ? `${agent.name} is working…`
        : "Wait for the other conversation to finish…";
    this.input.ariaLabel = placeholder;
    this.pointButton.disabled = isRunning;
    this.input.title =
      sendKey === "enter"
        ? `Runs ${agent.name}. Press Enter to send, or Option+Enter for a new line. Paste or drop images to send them too.`
        : `Runs ${agent.name}. Press Shift+Enter to send, or Enter for a new line. Paste or drop images to send them too.`;

    const { effort, model } = this.getChoices();
    const names = [
      model === undefined || model.id === DEFAULT_CHOICE ? "Default" : model.name,
      ...(effort === DEFAULT_CHOICE ? [] : [getEffortName(effort)]),
    ];
    this.modelButton.hidden = (agent.details?.models ?? []).length === 0;
    this.modelButton.textContent = `${names.join(" · ")} ▾`;
    this.modelButton.title = "Model and effort";
    if (this.modelMenu.matches(":popover-open")) {
      this.updateModelMenu();
    }
    this.pointButton.ariaPressed = String(state.isPointing);
    this.updateChips();
    this.updateInput();
  }

  /** Adds images to the message, as long as agents can see them. */
  private async addFiles(files: File[]): Promise<void> {
    for (const file of files) {
      if (!IMAGE_TYPES.includes(file.type)) {
        this.props.onError(`${file.name} isn’t a PNG, JPEG, GIF, or WebP image.`);
      } else if (file.size > MAX_IMAGE_SIZE) {
        this.props.onError(`${file.name} is too large to send. Try one under 5 MB.`);
      } else if (this.attachments.length >= MAX_ATTACHMENTS) {
        this.props.onError(`A message can have up to ${MAX_ATTACHMENTS} images.`);
        break;
      } else {
        const url = await readAsDataUrl(file);
        this.attachments.push({
          name: file.name || "Pasted image",
          mediaType: file.type as Attachment["mediaType"],
          data: url.split(",")[1] ?? "",
          url,
        });
      }
    }
    this.updateChips();
    this.input.focus();
  }

  /** Shows the images and area that go with the message. */
  private updateChips(): void {
    const area = this.state?.area ?? null;
    const remove = (label: string, onclick: () => void) =>
      createElement(
        "button",
        { className: "chip-remove", title: label, ariaLabel: label, onclick },
        [createIcon("close")],
      );
    this.chips.replaceChildren(
      ...(area === null
        ? []
        : [
            createElement("span", { className: "chip area-chip" }, [
              createIcon("target"),
              createElement("span", {}, [area]),
              remove("Stop pointing to this", () => this.props.onClearArea()),
            ]),
          ]),
      ...this.attachments.map((attachment) =>
        createElement("span", { className: "chip", title: attachment.name }, [
          createElement("img", { src: attachment.url, alt: "" }),
          createElement("span", {}, [attachment.name]),
          remove(`Remove ${attachment.name}`, () => {
            this.attachments = this.attachments.filter((other) => other !== attachment);
            this.updateChips();
          }),
        ]),
      ),
    );
    this.chips.hidden = this.chips.childElementCount === 0;
  }

  private updateModelMenu(): void {
    const models = this.state?.agent.details?.models ?? [];
    const { effort, model } = this.getChoices();
    const focused = document.activeElement;
    const focusedValue = focused instanceof HTMLInputElement ? [focused.name, focused.value] : null;
    const wasOpen = this.modelMenu.querySelector("details")?.open === true;

    const createModels = (isMinor: boolean) =>
      models
        .filter((other) => other.isMinor === isMinor)
        .map(({ description, id, name }) =>
          createRadio("model", id, name, description, id === model?.id, () =>
            this.props.onChangeSettings({ model: id }),
          ),
        );
    const minorModels = createModels(true);
    const efforts = model?.efforts ?? [];
    this.modelMenu.replaceChildren(
      createElement("h3", {}, ["Model"]),
      ...createModels(false),
      ...(minorModels.length === 0
        ? []
        : [
            createElement("details", { open: wasOpen || model?.isMinor === true }, [
              createElement("summary", {}, ["Other models"]),
              ...minorModels,
            ]),
          ]),
      ...(efforts.length === 0
        ? []
        : [
            createElement("h3", {}, ["Effort"]),
            createElement(
              "div",
              { className: "efforts" },
              [DEFAULT_CHOICE, ...efforts].map((id) =>
                createRadio("effort", id, getEffortName(id), "", id === effort, () =>
                  this.props.onChangeSettings({ effort: id }),
                ),
              ),
            ),
          ]),
    );
    if (focusedValue !== null) {
      [...this.modelMenu.querySelectorAll("input")]
        .find(({ name, value }) => name === focusedValue[0] && value === focusedValue[1])
        ?.focus();
    }
  }

  /** Returns what's chosen, except for anything that this agent or model doesn't have any more. */
  getChoices(): { model: AgentModel | undefined; modelId: string; effort: string } {
    const { agent, settings } = this.state!;
    return getChoices(agent, settings);
  }

  focus(): void {
    this.input.focus();
  }

  /** Starts a message, for the person to finish. */
  setText(text: string): void {
    this.input.value = text;
    this.updateInput();
    this.input.focus();
    this.input.setSelectionRange(text.length, text.length);
  }

  get isFocused(): boolean {
    return this.element.contains(document.activeElement);
  }

  private send(): void {
    const prompt = this.input.value.trim();
    if (prompt !== "" && this.state?.isRunning === false) {
      this.props.onSend(
        prompt,
        this.attachments.map(({ data, mediaType, name }) => ({ data, mediaType, name })),
      );
    }
  }

  clear(): void {
    this.input.value = "";
    this.attachments = [];
    this.updateChips();
    this.updateInput();
  }

  private updateInput(): void {
    if (!CSS.supports("field-sizing", "content")) {
      this.input.style.height = "auto";
      this.input.style.height = `${this.input.scrollHeight + 2}px`;
    }
    const isStoppable = this.isStoppable;
    this.sendButton.textContent = isStoppable ? "Stop" : "Send";
    this.sendButton.disabled =
      !isStoppable && (this.state?.isRunning === true || this.input.value.trim() === "");
  }

  private get isStoppable(): boolean {
    return this.state?.isRunning === true && this.state.canStop;
  }
}

/** Returns what's chosen for an agent, except for anything that it or its model doesn't have. */
export function getChoices(
  agent: AgentInfo,
  settings: AgentSettings,
): { model: AgentModel | undefined; modelId: string; effort: string } {
  const models = agent.details?.models ?? [];
  const model =
    models.find(({ id }) => id === settings.model) ??
    models.find(({ id }) => id === DEFAULT_CHOICE);
  // Without a list of them, all there is to go by is what's in the settings
  const isKnown = models.length > 0;
  return {
    model,
    modelId: isKnown ? (model?.id ?? DEFAULT_CHOICE) : settings.model,
    effort: !isKnown || model?.efforts.includes(settings.effort) ? settings.effort : DEFAULT_CHOICE,
  };
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("The image couldn't be read."));
    reader.readAsDataURL(file);
  });
}

function createRadio(
  name: string,
  value: string,
  label: string,
  description: string,
  checked: boolean,
  onChoose: () => void,
): HTMLElement {
  return createElement("label", { className: "choice" }, [
    createElement("input", { type: "radio", name, value, checked, onchange: onChoose }),
    createElement("span", {}, [
      label,
      description !== "" && createElement("small", {}, [description]),
    ]),
  ]);
}

function getEffortName(effort: string): string {
  const name = effort === "xhigh" ? "extra high" : effort;
  return `${name[0]!.toUpperCase()}${name.slice(1)}`;
}
