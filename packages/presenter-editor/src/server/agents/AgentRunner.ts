import { ChildProcess, spawn } from "child_process";
import { accessSync, constants, existsSync, mkdtempSync, realpathSync, rmSync, statSync } from "fs";
import { homedir, tmpdir } from "os";
import path from "path";
import { createInterface } from "readline";

import { AgentDetails, AgentEvent, AgentInfo, AgentRequest } from "../../shared/protocol";
import { combineAgentSettings, DEFAULT_CHOICE } from "../../shared/settings";
import { EditorError } from "../EditorError";
import { PROJECT_SETTINGS_FILE, SettingsStore } from "../SettingsStore";
import { SourceEditor } from "../SourceEditor";
import { SourceFiles } from "../SourceFiles";
import { Agent, AgentOutput, AgentTask } from "./Agent";
import { claudeCode } from "./claudeCode";
import { SkillStore } from "./SkillStore";

const AGENTS: Agent[] = [claudeCode];
/** How long an agent has to stop by itself, in milliseconds */
const STOP_TIMEOUT = 3000;
const MAX_ERROR_LENGTH = 500;
const DETAILS_TIMEOUT = 10_000;
/** Files that can run code outside of the browser without anybody choosing to run it. */
const PROTECTED_FILES = [".git/**", "node_modules/**", "vite.config.*", PROJECT_SETTINGS_FILE];

/** Runs agents that people already have on their computer, and makes what they do undoable. */
export class AgentRunner {
  private isRunning = false;
  private process: ChildProcess | null = null;
  private wasStopped = false;
  private readonly skills = new SkillStore();

  constructor(
    private readonly files: SourceFiles,
    private readonly editor: SourceEditor,
    private readonly settings: SettingsStore,
  ) {}

  /** Returns the agents that are installed, and what each says about itself. */
  getAgents(): Promise<AgentInfo[]> {
    const settings = this.settings.getFiles();
    return Promise.all(
      AGENTS.flatMap((agent) => {
        const command = findCommand(agent.command);
        const { configDirectory } = combineAgentSettings(settings, agent.id);
        return command === null ? [] : [this.getAgentInfo(agent, command, configDirectory)];
      }),
    );
  }

  private async getAgentInfo(
    agent: Agent,
    command: string,
    configDirectory: string,
  ): Promise<AgentInfo> {
    const info = {
      id: agent.id,
      name: agent.name,
      defaultConfigDirectory: `~/${agent.defaultConfigDirectory}`,
      canSandboxCommands: agent.canSandboxCommands(hasCommand),
    };
    if (configDirectory !== "" && !existsSync(expandHome(configDirectory))) {
      // The agent would create it, which isn't what someone who mistyped it wants
      return { ...info, details: null, problem: `There isn’t a folder at ${configDirectory}.` };
    }
    const details = await this.getDetails(agent, command, configDirectory);
    const variable = configDirectory === "" ? "" : `${agent.configVariable}="${configDirectory}" `;
    const signInCommand = `${variable.replace("~", "$HOME")}${agent.command}`;
    return {
      ...info,
      details,
      problem:
        details?.account === null
          ? `${agent.name} isn’t signed in. Run ${signInCommand} in a terminal to sign in.`
          : null,
    };
  }

  /** Asks an agent about itself. Newer or older versions might not answer, which is fine. */
  private getDetails(
    agent: Agent,
    command: string,
    configDirectory: string,
  ): Promise<AgentDetails | null> {
    return new Promise((resolve) => {
      const { arguments: args, input, parseEvent } = agent.detailsCommand;
      const child = spawn(command, args, {
        cwd: this.files.root,
        env: getEnvironment(agent, configDirectory),
        stdio: ["pipe", "pipe", "ignore"],
        timeout: DETAILS_TIMEOUT,
      });
      createInterface({ input: child.stdout }).on("line", (line) => {
        const details = parseLine(line, parseEvent);
        if (details) {
          resolve(details);
          child.kill();
        }
      });
      child.on("error", () => resolve(null));
      child.on("close", () => resolve(null));
      child.stdin.on("error", () => {});
      child.stdin.end(input);
    });
  }

  async run(request: AgentRequest, onEvent: (event: AgentEvent) => void): Promise<void> {
    const agent = AGENTS.find(({ id }) => id === request.agent);
    const command = agent && findCommand(agent.command);
    if (!agent || !command) {
      throw new EditorError("This agent isn't installed.");
    }
    if (this.isRunning) {
      throw new EditorError("An agent is already making changes.");
    }

    const settings = combineAgentSettings(this.settings.getFiles(), agent.id);
    const canRunCommands = settings.canRunCommands && agent.canSandboxCommands(hasCommand);
    // A conversation is only in the directory that it started with, even if another is chosen now
    const configDirectory = request.conversation?.configDirectory ?? settings.configDirectory;
    if (configDirectory !== "" && !existsSync(expandHome(configDirectory))) {
      throw new EditorError(`There isn’t a folder at ${configDirectory}.`);
    }

    this.isRunning = true;
    this.wasStopped = false;
    const outputDirectory = realpathSync(mkdtempSync(path.join(tmpdir(), "presenter-editor-")));
    try {
      const libraries = this.files.getLibraries();
      const editableDirectories = libraries
        .filter(({ isEditable }) => isEditable && request.canEditTemplates)
        .map(({ directory }) => directory);
      const readableDirectories = libraries
        .map(({ directory }) => directory)
        .filter((directory) => !editableDirectories.includes(directory));
      const agentDirectory = expandHome(
        configDirectory || process.env[agent.configVariable] || `~/${agent.defaultConfigDirectory}`,
      );
      const installedSkills = [
        agentDirectory,
        path.join(this.files.root, agent.defaultConfigDirectory),
      ]
        .map((directory) => path.join(directory, "skills", "presenter"))
        .filter(existsSync);
      const skillDirectory = installedSkills.length > 0 ? null : await this.skills.getDirectory();
      const task: AgentTask = {
        prompt: createPrompt(request),
        guidance: createGuidance(
          this.files.root,
          getRealPath(path.join(this.files.root, "node_modules/presenter")),
          skillDirectory,
          canRunCommands ? outputDirectory : null,
        ),
        image: request.image,
        conversation: request.conversation?.id ?? null,
        model: request.model === DEFAULT_CHOICE ? null : request.model,
        effort: request.effort === DEFAULT_CHOICE ? null : request.effort,
        canRunCommands,
        editableDirectories: [...editableDirectories, ...(canRunCommands ? [outputDirectory] : [])],
        readableDirectories: [
          ...readableDirectories,
          // If a directory is a link, then both the link and what it's to have to be readable
          ...installedSkills.flatMap((directory) => [directory, realpathSync(directory)]),
          ...(skillDirectory === null ? [] : [skillDirectory]),
        ],
        protectedFiles: PROTECTED_FILES,
      };

      const changedDirectories = [this.files.root, ...editableDirectories];
      const before = this.files.readAll(changedDirectories);
      const environment = getEnvironment(agent, configDirectory);
      const error = await this.runProcess(agent, command, task, environment, (output) => {
        if (output.type === "conversation") {
          onEvent({ type: "conversation", conversation: { id: output.id, configDirectory } });
        } else {
          onEvent(output);
        }
      });
      const { files, history } = await this.editor.recordChanges(
        before,
        this.files.readAll(changedDirectories),
      );
      onEvent({
        type: "finish",
        history,
        files: files.map((file) => path.relative(this.files.root, file)),
        error,
      });
    } finally {
      rmSync(outputDirectory, { recursive: true, force: true });
      this.isRunning = false;
    }
  }

  stop(): void {
    const { process } = this;
    this.wasStopped = true;
    if (process !== null) {
      process.kill();
      setTimeout(() => process.kill("SIGKILL"), STOP_TIMEOUT).unref();
    }
  }

  /** Runs an agent until it's done, and returns what went wrong if anything did. */
  private runProcess(
    agent: Agent,
    command: string,
    task: AgentTask,
    environment: NodeJS.ProcessEnv,
    onOutput: (output: Exclude<AgentOutput, { type: "error" }>) => void,
  ): Promise<string | null> {
    return new Promise((resolve) => {
      const child = spawn(command, agent.getArguments(task), {
        cwd: this.files.root,
        env: environment,
      });
      this.process = child;

      let error: string | null = null;
      let errorOutput = "";
      createInterface({ input: child.stdout }).on("line", (line) => {
        for (const output of parseLine(line, agent.parseEvent) ?? []) {
          if (output.type === "error") {
            error = output.message;
          } else {
            onOutput(output);
          }
        }
      });
      child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
        errorOutput = (errorOutput + chunk).slice(-MAX_ERROR_LENGTH);
      });
      const finish = (failure: string | null) => {
        this.process = null;
        resolve(this.wasStopped ? "Stopped." : failure);
      };
      child.on("error", ({ message }) => finish(message));
      child.on("close", (code) =>
        finish(
          error ??
            (code === 0 ? null : errorOutput.trim() || `${agent.name} stopped unexpectedly.`),
        ),
      );
      // It might not read its input if it fails to start
      child.stdin.on("error", () => {});
      child.stdin.end(agent.getInput(task));
    });
  }
}

function parseLine<T>(line: string, parseEvent: (event: unknown) => T): T | null {
  try {
    return parseEvent(JSON.parse(line));
  } catch {
    // Anything that isn't JSON isn't an event
    return null;
  }
}

/** Returns the environment for an agent to run in, which is where it's told which settings to use. */
function getEnvironment(agent: Agent, configDirectory: string): NodeJS.ProcessEnv {
  if (configDirectory === "") {
    return process.env;
  }
  const directory = expandHome(configDirectory);
  const isDefault = directory === path.join(homedir(), agent.defaultConfigDirectory);
  // Agents can keep things elsewhere unless this is set, so setting it to the default isn't the same
  return { ...process.env, [agent.configVariable]: isDefault ? undefined : directory };
}

/** Returns where a link leads, since agents don't always follow links when they search. */
function getRealPath(file: string): string {
  return existsSync(file) ? realpathSync(file) : file;
}

function expandHome(directory: string): string {
  return path.resolve(directory.replace(/^(~|\$HOME|\$\{HOME\})(?=$|[\\/])/, homedir()));
}

function findCommand(name: string): string | null {
  const directories = (process.env["PATH"] ?? "").split(path.delimiter).filter(Boolean);
  const names = process.platform === "win32" ? [`${name}.exe`] : [name];
  return (
    directories
      .flatMap((directory) => names.map((fileName) => path.join(directory, fileName)))
      .find(isExecutable) ?? null
  );
}

function hasCommand(name: string): boolean {
  return findCommand(name) !== null;
}

function isExecutable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/** Returns what to tell agents, with a directory for anything they save if they can run commands. */
function createGuidance(
  root: string,
  libraryDirectory: string,
  skillDirectory: string | null,
  outputDirectory: string | null,
): string {
  const skillGuidance =
    skillDirectory === null
      ? "If you have a skill for Presenter.js, use it."
      : `Read ${path.join(skillDirectory, "SKILL.md")} before you write any code, and what it refers to as you need it.`;
  return `
You're changing a presentation made with Presenter.js, a library for writing slides in TypeScript. The person you're helping is looking at it in a visual editor, which reloads whenever you save a file. The presentation is in ${root}, and paths that don't start with a slash are from there.

- Each message starts with what's on their screen, along with a picture of the slide. "This" usually means the selected object, or else the slide.
- A slide's \`objects\` are how it starts out. Its \`animations\` are a list of builds, which play one at a time as the presenter advances. Each build is one animation, or a list of them that play together. Build 0 is the slide before any of them.
- The build on the screen is only where they happen to be. Requests about how something looks, or about what's on the slide, usually mean the slide itself, even from a later build. Change or add animations if they ask for something to happen, like appearing, moving, or changing at some point. If an earlier build already animates what you're changing, make sure that the end result is still what they asked for.
- Keep changes small, and match how the code is already written. Use the components, constants, and theme that the presentation and its libraries already have. ${skillGuidance} The library's types are in ${libraryDirectory}.
- ${outputDirectory === null ? FILES_GUIDANCE : getCommandGuidance(outputDirectory)} Save a new file before saving anything that imports it.
- Don't change libraries outside of the presentation unless the message says that you can. If a request needs that, say that they can turn on "Edit template".
- Your last message is shown in a small box as plain text. Say what you changed in a sentence or two, without code or formatting. If a request could mean very different things, ask about it instead of guessing.
`.trim();
}

const FILES_GUIDANCE =
  "You can only read and edit files, so you can't run anything. The editor plays what you changed " +
  "as soon as you finish, so there's no need to say that you couldn't check it. Read what you " +
  "need to be sure that names, imports, and types are right.";

function getCommandGuidance(outputDirectory: string): string {
  return (
    "You can run commands, but they can't use the network or change files outside of the " +
    "presentation. Don't install anything, start a server, or use Git to change anything. Check " +
    "types after changing code. If you changed how something looks in a way that could go wrong, " +
    "like its layout, render only that slide and look at it, and save the images in " +
    `${outputDirectory}. Skip that for simple changes, since the person is waiting and the editor ` +
    "plays what you changed as soon as you finish."
  );
}

function createPrompt({ canEditTemplates, prompt, view }: AgentRequest): string {
  const lines = [
    ...view.news,
    view.slide,
    view.build,
    `Selected: ${view.selection ?? "nothing"}`,
    ...(canEditTemplates ? ["Libraries in this repository can be changed too."] : []),
  ];
  return `<screen>\n${lines.join("\n")}\n</screen>\n\n${prompt}`;
}
