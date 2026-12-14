import { AgentInfo } from "../shared/protocol";
import {
  combineAgentSettings,
  combineSettings,
  SavedSettings,
  SettingsChanges,
  SettingsFiles,
  SettingsScope,
} from "../shared/settings";
import { createElement } from "./dom";

interface SettingsDialogProps {
  readonly getFiles: () => SettingsFiles;
  readonly getAgents: () => AgentInfo[];
  readonly onChange: (scope: SettingsScope, changes: SettingsChanges) => Promise<void>;
}

/** Text for a select's option that means there isn't a setting */
const UNSET = "";

/** Changes the editor's settings, for every presentation or only this one. */
export class SettingsDialog {
  private scope: SettingsScope = "global";
  private readonly contents = createElement("div");
  readonly element = createElement("dialog", { className: "settings", ariaLabel: "Settings" }, [
    this.contents,
  ]);

  constructor(private readonly props: SettingsDialogProps) {
    // Clicks on the dialog itself, rather than its contents, are outside of it
    this.element.addEventListener("click", (event) => {
      if (event.target === this.element) {
        this.element.close();
      }
    });
  }

  open(): void {
    this.update();
    this.element.showModal();
  }

  /** Shows the settings as they are now. */
  update(): void {
    const files = this.props.getFiles();
    const { path, settings } = files[this.scope];
    const isProject = this.scope === "project";
    // What a setting is when this file doesn't have it
    const empty = { path: "", settings: {} };
    const inherited = isProject ? { ...files, project: empty } : { global: empty, project: empty };
    const inheritedSettings = combineSettings(inherited);
    const { playBuilds, sendKey } = inheritedSettings;
    const change = (changes: SettingsChanges) =>
      void this.props.onChange(this.scope, changes).then(() => this.update());

    const createChoice = <T extends string | boolean>(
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
      const inheritedAgent = findAgent(inheritedSettings.agent) ?? agents[0];
      const agent = findAgent(settings.agent) ?? inheritedAgent;
      if (agent === undefined || inheritedAgent === undefined) {
        const text = "None found. Install Claude Code to ask for changes, then reload this page.";
        return [createElement("p", {}, [text])];
      }
      const { canRunCommands, configDirectory } = combineAgentSettings(inherited, agent.id);
      const saved: NonNullable<SavedSettings["agents"]>[string] = settings.agents?.[agent.id] ?? {};
      const input = createElement("input", {
        ariaLabel: "Profile folder",
        placeholder: configDirectory || agent.defaultConfigDirectory,
        spellcheck: false,
        value: saved.configDirectory ?? "",
        onchange: () =>
          change({ agents: { [agent.id]: { configDirectory: input.value.trim() || null } } }),
      });
      return [
        createChoice(
          "Agent",
          "Used for new conversations.",
          agents.map(({ id, name }): [string, string] => [id, name]),
          findAgent(settings.agent)?.id,
          inheritedAgent.id,
          (value) => change({ agent: value }),
        ),
        createRow(
          "Profile folder",
          agent.problem ?? (agent.details && `Signed in as ${agent.details.account}`) ?? "",
          input,
        ),
        agent.canSandboxCommands
          ? createChoice(
              "Commands",
              "Lets it check its work, such as by rendering slides. Commands can’t use the " +
                "network or change files outside the presentation.",
              [
                [true, "Run in a sandbox"],
                [false, "Don’t run any"],
              ],
              saved.canRunCommands,
              canRunCommands,
              (value) => change({ agents: { [agent.id]: { canRunCommands: value } } }),
            )
          : createRow(
              "Commands",
              "",
              createElement("span", {}, [
                `It can’t run any, since ${agent.name}’s sandbox isn’t available on this computer.`,
              ]),
            ),
      ];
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

    const focused = document.activeElement?.ariaLabel;
    this.contents.replaceChildren(
      createElement("div", { className: "settings-header" }, [
        createElement("h2", {}, ["Settings"]),
        scopeSelect,
        createElement("span", { className: "spacer" }),
        createElement("button", { onclick: () => this.element.close() }, ["Done"]),
      ]),
      createChoice(
        "When going to a build",
        "Includes pressing → and choosing a build in the timeline.",
        [
          [true, "Play it"],
          [false, "Show how it ends"],
        ],
        settings.playBuilds,
        playBuilds,
        (value) => change({ playBuilds: value }),
      ),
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
      createElement("h3", {}, ["AI agent"]),
      ...createAgentRows(),
      createElement("p", { className: "settings-path" }, [`Saved in ${path}`]),
    );
    [...this.contents.querySelectorAll<HTMLElement>("select, input")]
      .find(({ ariaLabel }) => ariaLabel !== null && ariaLabel === focused)
      ?.focus();
  }
}

function createRow(label: string, hint: string, control: HTMLElement): HTMLElement {
  return createElement("div", { className: "settings-row" }, [
    createElement("span", {}, [label]),
    createElement("div", {}, [control, hint !== "" && createElement("small", {}, [hint])]),
  ]);
}
