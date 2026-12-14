import { AgentInfo, AgentModel } from "../shared/protocol";
import { AgentSettings, DEFAULT_CHOICE, Settings } from "../shared/settings";
import { createElement } from "./dom";
import { addMenu } from "./menu";

interface ComposerProps {
  readonly onSend: (prompt: string) => void;
  readonly onStop: () => void;
  readonly onChangeSettings: (changes: Partial<AgentSettings>) => void;
}

interface ComposerState {
  readonly agent: AgentInfo;
  readonly settings: AgentSettings;
  readonly sendKey: Settings["sendKey"];
  /** Whether this continues a conversation */
  readonly isReply: boolean;
  readonly isRunning: boolean;
}

/** Where to write a message to an agent, and choose how it answers. */
export class Composer {
  private state: ComposerState | null = null;

  private readonly input = createElement("textarea", {
    rows: 1,
    oninput: () => this.updateInput(),
    onkeydown: (event) => {
      // Enter also chooses a word when typing in some languages
      if (event.key === "Enter" && !event.isComposing) {
        if (event.shiftKey === (this.state?.sendKey === "shift+enter")) {
          event.preventDefault();
          this.send();
        }
      } else if (event.key === "Escape") {
        this.input.blur();
      }
    },
  });
  /** Says which model and effort level are chosen, and opens the menu to change them */
  private readonly modelButton = createElement("button", { className: "model-button" });
  private readonly modelMenu = createElement("div", { className: "model-menu" });
  private readonly sendButton = createElement("button", {
    className: "primary",
    onclick: () => (this.state?.isRunning ? this.props.onStop() : this.send()),
  });

  readonly element = createElement("div", { className: "composer", hidden: true }, [
    this.input,
    createElement("div", { className: "composer-options" }, [
      this.modelButton,
      this.modelMenu,
      createElement("span", { className: "spacer" }),
      this.sendButton,
    ]),
  ]);

  constructor(private readonly props: ComposerProps) {
    addMenu(this.modelButton, this.modelMenu, () => this.updateModelMenu());
  }

  update(state: ComposerState): void {
    this.state = state;
    const { agent, isReply, sendKey } = state;
    this.element.hidden = false;
    const placeholder = isReply ? `Reply to ${agent.name}…` : "Describe a change…";
    this.input.placeholder = placeholder;
    this.input.ariaLabel = placeholder;
    this.input.title =
      sendKey === "enter"
        ? `Runs ${agent.name}. Press Enter to send, or Shift+Enter for a new line.`
        : `Runs ${agent.name}. Press Shift+Enter to send, or Enter for a new line.`;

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
    this.updateInput();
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
    const models = agent.details?.models ?? [];
    const model =
      models.find(({ id }) => id === settings.model) ??
      models.find(({ id }) => id === DEFAULT_CHOICE);
    // Without a list of them, all there is to go by is what's in the settings
    const isKnown = models.length > 0;
    return {
      model,
      modelId: isKnown ? (model?.id ?? DEFAULT_CHOICE) : settings.model,
      effort:
        !isKnown || model?.efforts.includes(settings.effort) ? settings.effort : DEFAULT_CHOICE,
    };
  }

  focus(): void {
    this.input.focus();
  }

  private send(): void {
    const prompt = this.input.value.trim();
    if (prompt !== "" && this.state?.isRunning === false) {
      this.props.onSend(prompt);
    }
  }

  clear(): void {
    this.input.value = "";
    this.updateInput();
  }

  private updateInput(): void {
    if (!CSS.supports("field-sizing", "content")) {
      this.input.style.height = "auto";
      this.input.style.height = `${this.input.scrollHeight + 2}px`;
    }
    const isRunning = this.state?.isRunning === true;
    this.sendButton.textContent = isRunning ? "Stop" : "Send";
    this.sendButton.disabled = !isRunning && this.input.value.trim() === "";
  }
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
