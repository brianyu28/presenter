import { AgentInfo, ApiKeyInfo, PROVIDER_NAMES } from "../../shared/protocol";
import {
  combineAgentSettings,
  combineSettings,
  NO_AGENT,
  SavedSettings,
  SettingsChanges,
  SettingsFiles,
  SettingsScope,
} from "../../shared/settings";
import { api } from "../api";
import { closeOnBackdrop } from "./dialog";
import { createElement, isEnter } from "./dom";

export interface Versions {
  readonly editor: string;
  readonly presenter: string | null;
}

interface SettingsDialogProps {
  readonly getFiles: () => SettingsFiles;
  readonly getVersions: () => Versions | null;
  readonly getAgents: () => AgentInfo[];
  readonly onChange: (scope: SettingsScope, changes: SettingsChanges) => Promise<void>;
  /** Asks agents about themselves again, after something that they depend on has changed */
  readonly onAgentsChange: () => Promise<void>;
}

/** Text for a select's option that means there isn't a setting */
const UNSET = "";

type SettingsTab = "general" | "agent";

/** Changes the editor's settings, for every presentation or only this one. */
export class SettingsDialog {
  private scope: SettingsScope = "global";
  private tab: SettingsTab = "general";
  /** Why an API key couldn't be saved, if it couldn't */
  private keyError: string | null = null;
  private readonly contents = createElement("div");
  readonly element = createElement("dialog", { className: "settings", ariaLabel: "Settings" }, [
    this.contents,
  ]);

  constructor(private readonly props: SettingsDialogProps) {
    closeOnBackdrop(this.element);
  }

  open(): void {
    this.keyError = null;
    this.update();
    this.element.showModal();
  }

  /**
   * Shows the settings as they are now. If they change by themselves, like when agents have said
   * what they are, what's being typed in a field stays.
   */
  update({ keepsTyping = false }: { keepsTyping?: boolean } = {}): void {
    const files = this.props.getFiles();
    const { path, settings } = files[this.scope];
    const isProject = this.scope === "project";
    // What a setting is when this file doesn't have it
    const empty = { path: "", settings: {} };
    const inherited = isProject ? { ...files, project: empty } : { global: empty, project: empty };
    const inheritedSettings = combineSettings(inherited);
    const { appearance, keepChanges, playBuilds, sendKey, vimKeys } = inheritedSettings;
    const change = (changes: SettingsChanges) =>
      void this.props.onChange(this.scope, changes).then(() => this.update());

    const createChoice = <T extends string | number | boolean>(
      label: string,
      hint: string,
      choices: [value: T, name: string][],
      value: T | undefined,
      inheritedValue: T,
      onChange: (value: T | null) => void,
    ) => {
      const select = createElement("select", {
        ariaLabel: label,
        onchange: () =>
          onChange(choices.find(([choice]) => String(choice) === select.value)?.[0] ?? null),
      });
      const inheritedName = choices.find(([choice]) => choice === inheritedValue)![1];
      select.append(
        ...(isProject
          ? [
              createElement("option", { value: UNSET }, [
                `Same as all presentations (${inheritedName})`,
              ]),
            ]
          : []),
        ...choices.map(([choice, name]) =>
          createElement("option", { value: String(choice) }, [name]),
        ),
      );
      select.value = String(value ?? (isProject ? UNSET : inheritedValue));
      return createRow(label, hint, select);
    };

    const createAgentRows = () => {
      const agents = this.props.getAgents();
      const findAgent = (id: string | undefined) => agents.find((agent) => agent.id === id);
      // Anything that isn't an agent, like an empty setting, means not to use one
      const toChoice = (id: string | undefined) =>
        id === undefined ? undefined : (findAgent(id)?.id ?? NO_AGENT);
      const inheritedChoice = toChoice(inheritedSettings.agent)!;
      const agent = findAgent(settings.agent) ?? findAgent(inheritedSettings.agent);
      const agentChoice = createChoice(
        "Agent",
        agent === undefined
          ? "Choose one to ask for changes in a box over the slide."
          : agent.isInstalled
            ? ""
            : (agent.problem ?? ""),
        [[NO_AGENT, "None"], ...agents.map(({ id, name }): [string, string] => [id, name])],
        toChoice(settings.agent),
        inheritedChoice,
        (value) => change({ agent: value }),
      );
      if (agent === undefined || !agent.isInstalled) {
        return [agentChoice];
      }
      const { canRunCommands, configDirectory, signIn } = combineAgentSettings(inherited, agent.id);
      const saved: NonNullable<SavedSettings["agents"]>[string] = settings.agents?.[agent.id] ?? {};
      const { accountName, apiKey, defaultConfigDirectory } = agent;
      const usesKey = accountName === null || (saved.signIn ?? signIn) === "apiKey";
      const input = createElement("input", {
        ariaLabel: "Profile folder",
        placeholder: configDirectory || defaultConfigDirectory || "",
        spellcheck: false,
        value: saved.configDirectory ?? "",
        onchange: () =>
          change({ agents: { [agent.id]: { configDirectory: input.value.trim() || null } } }),
      });
      const signedIn = agent.details && `Signed in as ${agent.details.account}`;
      return [
        agentChoice,
        // What's next is only about this agent
        createElement("h3", {}, [agent.name]),
        accountName !== null && apiKey !== null
          ? createChoice(
              "Sign in with",
              "",
              [
                ["account", accountName],
                ["apiKey", `${PROVIDER_NAMES[apiKey.provider]} API key`],
              ],
              saved.signIn,
              signIn,
              (value) =>
                void this.props
                  .onChange(this.scope, { agents: { [agent.id]: { signIn: value } } })
                  // Another way of signing in can have other models
                  .then(() => this.props.onAgentsChange()),
            )
          : null,
        usesKey && apiKey !== null ? this.createKeyRow(apiKey, agent.problem) : null,
        defaultConfigDirectory === null
          ? null
          : createRow("Profile folder", usesKey ? "" : (agent.problem ?? signedIn ?? ""), input),
        agent.commandsNote === null
          ? createChoice(
              "Commands",
              "",
              [
                [true, "Run in a sandbox"],
                [false, "Don’t run any"],
              ],
              saved.canRunCommands,
              canRunCommands,
              (value) => change({ agents: { [agent.id]: { canRunCommands: value } } }),
            )
          : createRow("Commands", "", createElement("span", {}, [agent.commandsNote])),
        // These are about asking for changes, whichever agent does it
        createElement("h3", {}, ["Conversations"]),
        createChoice(
          "Send messages with",
          "",
          [
            ["enter", "Enter (Shift+Enter for a new line)"],
            ["shift+enter", "Shift+Enter (Enter for a new line)"],
          ],
          settings.sendKey,
          sendKey,
          (value) => change({ sendKey: value }),
        ),
        createChoice(
          "Keep changes",
          "To see and undo what each reply changed.",
          getKeepChoices([settings.keepChanges, keepChanges]),
          settings.keepChanges,
          keepChanges,
          (value) => change({ keepChanges: value }),
        ),
      ].filter((row) => row !== null);
    };

    const scopeSelect = createElement("select", {
      ariaLabel: "Which presentations",
      onchange: () => {
        this.scope = scopeSelect.value as SettingsScope;
        this.update();
      },
    });
    scopeSelect.append(
      createElement("option", { value: "global" }, ["All presentations"]),
      createElement("option", { value: "project" }, ["Only this presentation"]),
    );
    scopeSelect.value = this.scope;

    const tabs: [SettingsTab, string][] = [
      ["general", "General"],
      ["agent", "AI"],
    ];
    const generalRows = () => [
      createChoice(
        "Appearance",
        "",
        [
          ["system", "Same as system"],
          ["light", "Light"],
          ["dark", "Dark"],
        ],
        settings.appearance,
        appearance,
        (value) => change({ appearance: value }),
      ),
      createChoice(
        "Animations",
        "",
        [
          [true, "Play"],
          [false, "Show end state"],
        ],
        settings.playBuilds,
        playBuilds,
        (value) => change({ playBuilds: value }),
      ),
      createChoice(
        "Code keys",
        "",
        [
          [false, "Standard"],
          [true, "Vim"],
        ],
        settings.vimKeys,
        vimKeys,
        (value) => change({ vimKeys: value }),
      ),
    ];

    const focusedElement = document.activeElement;
    const focused = focusedElement?.ariaLabel;
    const typing =
      keepsTyping &&
      focusedElement instanceof HTMLInputElement &&
      this.contents.contains(focusedElement)
        ? focusedElement
        : null;
    this.contents.replaceChildren(
      createElement("div", { className: "settings-header" }, [
        createElement("h2", {}, ["Settings"]),
        scopeSelect,
        createElement("span", { className: "spacer" }),
        createElement("button", { onclick: () => this.element.close() }, ["Done"]),
      ]),
      createElement(
        "div",
        { className: "tabs settings-tabs", role: "tablist" },
        tabs.map(([tab, name]) =>
          createElement(
            "button",
            {
              role: "tab",
              ariaSelected: String(tab === this.tab),
              onclick: () => {
                this.tab = tab;
                this.update();
              },
            },
            [name],
          ),
        ),
      ),
      ...(this.tab === "general" ? generalRows() : createAgentRows()),
      createElement("p", { className: "settings-path" }, [`Saved in ${path}`]),
      ...this.createVersions(),
    );
    const next = [...this.contents.querySelectorAll<HTMLElement>("select, input")].find(
      ({ ariaLabel }) => ariaLabel !== null && ariaLabel === focused,
    );
    if (typing !== null && next instanceof HTMLInputElement) {
      next.value = typing.value;
      next.setSelectionRange(typing.selectionStart, typing.selectionEnd);
    }
    next?.focus();
  }

  /** Says which versions of the editor and Presenter.js are running. */
  private createVersions(): HTMLElement[] {
    const versions = this.props.getVersions();
    if (versions === null) {
      return [];
    }
    const presenter = versions.presenter ?? "not found";
    return [
      createElement("p", { className: "settings-versions" }, [
        `Presenter.js ${presenter} · Editor ${versions.editor}`,
      ]),
    ];
  }

  /** Saves a key, which is never shown again, so it only says how the key ends. */
  private createKeyRow(apiKey: ApiKeyInfo, problem: string | null): HTMLElement {
    const label = `${PROVIDER_NAMES[apiKey.provider]} API key`;
    const { ending, provider, storage, variable } = apiKey;
    const saveKey = (action: Promise<unknown>) => {
      saveButton.disabled = true;
      removeButton.disabled = true;
      void action
        .then(
          () => (this.keyError = null),
          (error: Error) => (this.keyError = error.message),
        )
        .then(() => this.props.onAgentsChange())
        .finally(() => this.update());
    };
    const input = createElement("input", {
      type: "password",
      ariaLabel: label,
      autocomplete: "off",
      placeholder: ending === null ? "Paste a key" : `Key ending in ${ending}`,
      spellcheck: false,
      onkeydown: (event) => {
        if (isEnter(event)) {
          saveButton.click();
        }
      },
    });
    const saveButton = createElement(
      "button",
      {
        onclick: () => {
          if (input.value.trim() !== "") {
            saveKey(api.setApiKey({ provider, key: input.value }));
          }
        },
      },
      ["Save"],
    );
    const removeButton = createElement(
      "button",
      {
        hidden: ending === null,
        onclick: () => saveKey(api.removeApiKey({ provider })),
      },
      ["Remove"],
    );
    const hint =
      ending !== null
        ? `Key ending in ${ending}, saved in ${storage} for every presentation.`
        : variable !== null
          ? `Uses ${variable} from the editor’s environment unless one is saved here, in ${storage}.`
          : `Saved in ${storage} for every presentation, not with the settings.`;
    // Without a key, the hint already says what to do
    const shownProblem = ending === null && variable === null ? null : problem;
    return createRow(
      label,
      [this.keyError ?? shownProblem, hint].filter((text) => text !== null).join(" "),
      createElement("div", { className: "api-key" }, [input, saveButton, removeButton]),
    );
  }
}

/** The choices for how many replies keep their changes, including any that a file has. */
function getKeepChoices(values: (number | "all" | undefined)[]): [number | "all", string][] {
  const counts = new Set([0, 1, 5, ...values.filter((value) => typeof value === "number")]);
  return [
    ...[...counts]
      .sort((a, b) => a - b)
      .map((count): [number, string] => [
        count,
        count === 0
          ? "Don’t keep them"
          : count === 1
            ? "For the last reply"
            : `For the last ${count} replies`,
      ]),
    ["all", "For every reply"],
  ];
}

function createRow(label: string, hint: string, control: HTMLElement): HTMLElement {
  return createElement("div", { className: "settings-row" }, [
    createElement("span", {}, [label]),
    createElement("div", {}, [control, hint !== "" && createElement("small", {}, [hint])]),
  ]);
}
