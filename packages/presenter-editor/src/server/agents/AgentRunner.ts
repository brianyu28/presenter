import { ChildProcess, spawn } from "child_process";
import { randomUUID } from "crypto";
import {
  accessSync,
  constants,
  existsSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "fs";
import { homedir, tmpdir } from "os";
import path from "path";
import { createInterface } from "readline";
import { isUtf8 } from "buffer";

import {
  AgentDetails,
  AgentEvent,
  AgentInfo,
  AgentRequest,
  HistoryState,
  PROVIDER_NAMES,
  TurnChange,
} from "../../shared/protocol";
import { AgentSettings, combineAgentSettings, DEFAULT_CHOICE } from "../../shared/settings";
import { EditorError } from "../EditorError";
import { contains, findInstalledPackage } from "../fileSystem";
import { PRESENTER } from "../presenterApi";
import { SettingsStore } from "../SettingsStore";
import { FileChange, SourceEditor } from "../SourceEditor";
import { Snapshot, SourceFiles } from "../SourceFiles";
import { Agent, AgentOutput, AgentTask, Exchange, Step } from "./Agent";
import { claudeCode } from "./claudeCode";
import { codex } from "./codex";
import { KeyStore } from "./KeyStore";
import { SkillStore } from "./SkillStore";
import { PICTURE_TOOL_NAME } from "./pictureTool";
import { isProtected, PROTECTED_FILES } from "./protectedFiles";
import { SlidePictures } from "./SlidePictures";

const AGENTS: Agent[] = [claudeCode, codex];
/** How long an agent has to stop by itself, in milliseconds */
const STOP_TIMEOUT = 3000;
const MAX_ERROR_LENGTH = 500;
const DETAILS_TIMEOUT = 10_000;
/** What the skill for Presenter.js is called, wherever it's installed */
const SKILL_NAME = "presenter";
/** Runs the agents that people have on their computer, and makes what they do undoable. */
export class AgentRunner {
  private isRunning = false;
  /** How many changes to settings files the person has asked for that haven't finished */
  private settingsChangeCount = 0;
  /** Stops the agent that's running, if one is */
  private stopAgent: (() => void) | null = null;
  private wasStopped = false;
  private readonly skills = new SkillStore();
  readonly keys = new KeyStore(hasCommand);
  readonly pictures = new SlidePictures();
  /** Where the editor's MCP server is, once the server is listening */
  private pictureUrl: string | null = null;
  /** What the agent that's running has to send to use the MCP server, which only it can */
  private pictureToken: string | null = null;

  /** Changes to settings files that were taken away after agents ran, which can be made again */
  private readonly takenChanges: FileChange[] = [];

  constructor(
    private readonly files: SourceFiles,
    private readonly editor: SourceEditor,
    private readonly settings: SettingsStore,
  ) {}

  /** Notes where the editor's server is, so that agents can ask it for pictures of slides. */
  setPictureUrl(url: string): void {
    this.pictureUrl = url;
  }

  /** Whether a request to the MCP server is from the agent that's running. */
  canUsePictures(token: string | undefined): boolean {
    return this.pictureToken !== null && token === this.pictureToken;
  }

  /**
   * Makes a change to settings files that the person asked for, which can't happen while an agent
   * is running, since settings files are put back after it.
   */
  async changeSettingsFiles<T>(change: () => T | Promise<T>): Promise<T> {
    if (this.isRunning) {
      throw new EditorError(
        "This changes the presentation’s settings files, so it has to wait until the agent is done.",
      );
    }
    this.settingsChangeCount++;
    try {
      return await change();
    } finally {
      this.settingsChangeCount--;
    }
  }

  /**
   * Makes changes to settings files again that were put back after an agent ran. Only changes that
   * the editor took away itself can be made, whatever is asked for, since nothing else that the
   * editor's page asks for is allowed to write to those files.
   */
  bringBack(changes: TurnChange[]): Promise<HistoryState> {
    return this.changeSettingsFiles(() => {
      const taken = changes.map((change) =>
        this.takenChanges.find((other) =>
          isSameChange(getTurnChange(this.files.root, other), change),
        ),
      );
      if (!taken.every((change) => change !== undefined)) {
        throw new EditorError(
          "The editor has started again since those changes were put back, so it can’t bring them back.",
        );
      }
      // Putting back the opposite change makes the change again
      return this.editor.revert(
        taken.map(({ after, before, file }) => ({ file, before: after, after: before })),
        true,
      );
    });
  }

  /** Returns the agents that can be used, and what each says about itself. */
  getAgents(): Promise<AgentInfo[]> {
    const settings = this.settings.getFiles();
    return Promise.all(
      AGENTS.map((agent) => {
        const command = findCommand(agent.command);
        return command === null
          ? Promise.resolve(getMissingInfo(agent))
          : this.getInfo(agent, command, combineAgentSettings(settings, agent.id));
      }),
    );
  }

  private async getInfo(
    agent: Agent,
    command: string,
    { configDirectory, signIn }: AgentSettings,
  ): Promise<AgentInfo> {
    const canSandbox = agent.canSandboxCommands(hasCommand);
    const info = {
      id: agent.id,
      name: agent.name,
      defaultConfigDirectory: `~/${agent.defaultConfigDirectory}`,
      commandsNote: agent.needsCommands
        ? "It always runs them in a sandbox without the network, since it reads files with them."
        : canSandbox
          ? null
          : `It can’t run any, since ${agent.name}’s sandbox isn’t available on this computer.`,
      accountName: agent.accountName,
      apiKey: await this.keys.getInfo(agent.apiKey.provider, agent.apiKey.variable),
      isInstalled: true,
    };
    if (agent.needsCommands && !canSandbox) {
      const problem = `${agent.name} can’t be used, since its sandbox isn’t available on this computer.`;
      return { ...info, details: null, problem };
    }
    if (configDirectory !== "" && !existsSync(expandHome(configDirectory))) {
      // The agent would create it, which isn't what someone who mistyped it wants
      return { ...info, details: null, problem: `There isn’t a folder at ${configDirectory}.` };
    }
    const key =
      signIn === "apiKey"
        ? await this.keys.get(agent.apiKey.provider, agent.apiKey.variable)
        : null;
    if (signIn === "apiKey" && key === null) {
      return { ...info, details: null, problem: getMissingKeyProblem(agent) };
    }
    const details = await this.getDetails(command, agent.getDetails(key), configDirectory, agent);
    const variable = configDirectory === "" ? "" : `${agent.configVariable}="${configDirectory}" `;
    const signInCommand = `${variable.replace("~", "$HOME")}${agent.command}`;
    return {
      ...info,
      details,
      problem:
        key === null && details?.account === null
          ? `${agent.name} isn’t signed in. Run ${signInCommand} in a terminal to sign in.`
          : null,
    };
  }

  /** Asks an agent about itself. Newer or older versions might not answer, which is fine. */
  private getDetails(
    command: string,
    exchange: Exchange<AgentDetails>,
    configDirectory: string,
    agent: Agent,
  ): Promise<AgentDetails | null> {
    return new Promise((resolve) => {
      const child = talk(command, exchange, {
        cwd: this.files.root,
        env: getEnvironment(agent, configDirectory, exchange),
        timeout: DETAILS_TIMEOUT,
        onResult: (details) => {
          resolve(details);
          child.kill();
        },
      });
      child.on("error", () => resolve(null));
      child.on("close", () => resolve(null));
    });
  }

  async run(request: AgentRequest, onEvent: (event: AgentEvent) => void): Promise<void> {
    const agent = AGENTS.find(({ id }) => id === request.agent);
    const command = agent === undefined ? null : findCommand(agent.command);
    if (agent === undefined || command === null) {
      throw new EditorError("This agent isn't installed.");
    }
    if (this.isRunning) {
      throw new EditorError("An agent is already making changes.");
    }
    if (this.settingsChangeCount > 0) {
      throw new EditorError("Packages are being installed. Try again once that’s done.");
    }
    // Before anything that waits, so that a second run can't start in the meantime
    this.isRunning = true;
    this.wasStopped = false;
    let outputDirectory: string | null = null;
    try {
      const settings = combineAgentSettings(this.settings.getFiles(), agent.id);
      const usesKey = settings.signIn === "apiKey";
      const key = usesKey
        ? await this.keys.get(agent.apiKey.provider, agent.apiKey.variable)
        : null;
      if (usesKey && key === null) {
        throw new EditorError(getMissingKeyProblem(agent));
      }
      const canSandbox = agent.canSandboxCommands(hasCommand);
      if (agent.needsCommands && !canSandbox) {
        throw new EditorError(`${agent.name}’s sandbox isn’t available on this computer.`);
      }
      const canRunCommands = canSandbox && (agent.needsCommands || settings.canRunCommands);
      // A conversation is only in the directory that it started with, even if another is chosen now
      const configDirectory = request.conversation?.configDirectory ?? settings.configDirectory;
      if (configDirectory !== "" && !existsSync(expandHome(configDirectory))) {
        throw new EditorError(`There isn’t a folder at ${configDirectory}.`);
      }

      this.pictures.begin(onEvent);
      const pictureToken = randomUUID();
      this.pictureToken = pictureToken;
      const pictureServer =
        this.pictureUrl === null ? null : { url: this.pictureUrl, token: pictureToken };
      const canSeeSlides = pictureServer !== null;
      outputDirectory = realpathSync(mkdtempSync(path.join(tmpdir(), "presenter-editor-")));
      const libraries = this.files.getLibraries();
      const editableDirectories = libraries
        .filter(({ isEditable }) => isEditable && request.canEditSharedCode)
        .map(({ directory }) => directory);
      const readableDirectories = libraries
        .map(({ directory }) => directory)
        .filter((directory) => !editableDirectories.includes(directory));
      const library = findInstalledPackage(this.files.root, PRESENTER.package);
      // In a workspace, packages are installed in a folder above the presentation
      const sharedPackages =
        library === null || contains(this.files.root, library) ? [] : [path.dirname(library)];
      const installedSkills = findInstalledSkills(agent, configDirectory, this.files.root);
      const skillDirectory = installedSkills.length > 0 ? null : await this.skills.getDirectory();
      const task: AgentTask = {
        prompt: createPrompt(request),
        guidance: createGuidance(
          this.files.root,
          getRealPath(library ?? path.join(this.files.root, "node_modules", PRESENTER.package)),
          getSkillGuidance(skillDirectory),
          canRunCommands ? outputDirectory : null,
          canSeeSlides,
        ),
        image: request.image,
        attachments: request.attachments,
        conversation: request.conversation?.id ?? null,
        model: request.model === DEFAULT_CHOICE ? null : request.model,
        effort: request.effort === DEFAULT_CHOICE ? null : request.effort,
        canRunCommands,
        directory: this.files.root,
        editableDirectories: [...editableDirectories, ...(canRunCommands ? [outputDirectory] : [])],
        readableDirectories: [
          ...readableDirectories,
          ...sharedPackages,
          // If a directory is a link, then both the link and what it's to have to be readable
          ...installedSkills.flatMap((directory) => [directory, realpathSync(directory)]),
          ...(skillDirectory === null ? [] : [skillDirectory]),
        ],
        protectedFiles: PROTECTED_FILES,
        skillDirectory,
        pictureServer,
      };

      const changedDirectories = [this.files.root, ...editableDirectories];
      const before = this.files.takeSnapshot(changedDirectories);
      const onOutput = (output: Exclude<AgentOutput, { type: "error" }>) => {
        if (output.type === "conversation") {
          onEvent({ type: "conversation", conversation: { id: output.id, configDirectory } });
        } else {
          onEvent(output);
        }
      };
      const error = this.wasStopped
        ? "Stopped."
        : await this.runProcess(agent, command, task, key, configDirectory, onOutput);
      const notes: string[] = [];
      let putBack: TurnChange[] = [];
      try {
        const after = this.files.takeSnapshot(changedDirectories);
        const restored = restoreProtectedFiles(before.contents, after.contents, changedDirectories);
        this.takenChanges.push(...restored);
        putBack = restored.map((change) => getTurnChange(this.files.root, change));
        if (putBack.length > 0) {
          notes.push(
            `${putBack.map(({ file }) => file).join(", ")} changed while ${agent.name} was working, and ${putBack.length === 1 ? "was" : "were"} put back, since agents can’t change settings files. If that was you, you can bring your changes back.`,
          );
        }
        const tooLarge = findLargeChanges(before, after);
        for (const file of tooLarge) {
          before.contents.delete(file);
          after.contents.delete(file);
        }
        if (tooLarge.length > 0) {
          notes.push(
            `Changed ${describeFiles(this.files.root, tooLarge)}, which ${tooLarge.length === 1 ? "is" : "are"} too large to undo here.`,
          );
        }
        const { edits, files, history } = await this.editor.recordChanges(
          before.contents,
          after.contents,
        );
        onEvent({
          type: "finish",
          history,
          files: files.map((file) => path.relative(this.files.root, file)),
          changes: edits.map((edit) => getTurnChange(this.files.root, edit)),
          putBack,
          error,
          notes,
        });
      } catch (cause) {
        // The turn still has to finish, even though what the agent changed can't be undone here
        const problem = `What ${agent.name} changed couldn’t be recorded, so it can’t be undone here. ${cause instanceof Error ? cause.message : String(cause)}`;
        onEvent({
          type: "finish",
          history: this.editor.getHistory(),
          files: [],
          changes: [],
          putBack,
          error: error === null ? problem : `${error} ${problem}`,
          notes,
        });
      }
    } finally {
      if (outputDirectory !== null) {
        rmSync(outputDirectory, { recursive: true, force: true });
      }
      this.pictures.end();
      this.pictureToken = null;
      this.isRunning = false;
    }
  }

  stop(): void {
    this.wasStopped = true;
    this.stopAgent?.();
  }

  /** Runs an agent's command until it's done, and returns what went wrong if anything did. */
  private runProcess(
    agent: Agent,
    command: string,
    task: AgentTask,
    key: string | null,
    configDirectory: string,
    onOutput: (output: Exclude<AgentOutput, { type: "error" }>) => void,
  ): Promise<string | null> {
    return new Promise((resolve) => {
      const exchange = agent.run(task, key);
      let error: string | null = null;
      let errorOutput = "";
      const child = talk(command, exchange, {
        cwd: this.files.root,
        env: getEnvironment(agent, configDirectory, exchange),
        onResult: (output) => {
          if (output.type === "error") {
            // The first is the most specific, since it's followed by a summary
            error ??= output.message;
          } else {
            onOutput(output);
          }
        },
      });
      this.stopAgent = () => {
        child.kill();
        setTimeout(() => child.kill("SIGKILL"), STOP_TIMEOUT).unref();
      };
      child.stderr!.setEncoding("utf8").on("data", (chunk: string) => {
        errorOutput = (errorOutput + chunk).slice(-MAX_ERROR_LENGTH);
      });
      const finish = (failure: string | null) => {
        this.stopAgent = null;
        resolve(this.wasStopped ? "Stopped." : failure);
      };
      child.on("error", ({ message }) => finish(`${agent.name} couldn’t start. ${message}`));
      child.on("close", (code) =>
        finish(
          error ??
            (code === 0
              ? null
              : `${agent.name} stopped unexpectedly.${errorOutput.trim() === "" ? "" : ` ${errorOutput.trim()}`}`),
        ),
      );
    });
  }
}

/**
 * Starts an agent's command, and talks to it in lines of JSON as the exchange says to, until the
 * exchange says that it has nothing more to say or the command stops.
 */
function talk<T>(
  command: string,
  exchange: Exchange<T>,
  options: {
    readonly cwd: string;
    readonly env: NodeJS.ProcessEnv;
    readonly timeout?: number;
    readonly onResult: (result: T) => void;
  },
): ChildProcess {
  const child = spawn(command, [...exchange.arguments], {
    cwd: options.cwd,
    env: options.env,
    timeout: options.timeout,
  });
  // It might not read its input if it fails to start
  child.stdin.on("error", () => {});
  child.stderr.resume();
  const take = ({ end, results = [], send = [] }: Step<T>) => {
    // Some commands keep going after their input ends, and only need to be given it once
    if (child.stdin.writable) {
      for (const message of send) {
        child.stdin.write(`${JSON.stringify(message)}\n`);
      }
      if (end) {
        child.stdin.end();
      }
    }
    results.forEach(options.onResult);
  };
  createInterface({ input: child.stdout }).on("line", (line) => {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      // Anything that isn't JSON isn't a message
      return;
    }
    // A message that the exchange doesn't expect, like `null`, is left out rather than stopping
    // the editor
    try {
      take(exchange.read(message));
    } catch {
      return;
    }
  });
  take(exchange.start);
  return child;
}

/**
 * Puts back settings files that changed while an agent was running, before anything can load them,
 * and returns the changes that were taken away. Agents are told that they can't change them, but a
 * command could still get around that. There's no telling whether the person changed them instead.
 */
function restoreProtectedFiles(
  before: Map<string, Buffer>,
  after: Map<string, Buffer>,
  directories: string[],
): FileChange[] {
  const restored: FileChange[] = [];
  for (const file of new Set([...before.keys(), ...after.keys()])) {
    const root = directories.find((directory) => contains(directory, file));
    const contents = before.get(file);
    if (
      root === undefined ||
      !isProtected(path.relative(root, file)) ||
      (contents !== undefined && after.get(file)?.equals(contents))
    ) {
      continue;
    }
    restored.push({ file, before: contents ?? null, after: after.get(file) ?? null });
    if (contents === undefined) {
      rmSync(file, { force: true });
      after.delete(file);
    } else {
      writeFileSync(file, contents);
      after.set(file, contents);
    }
  }
  return restored;
}

/** Returns files that are too large to keep a copy of that changed, which can't be undone. */
function findLargeChanges(before: Snapshot, after: Snapshot): string[] {
  return [...new Set([...before.large.keys(), ...after.large.keys()])].filter(
    (file) => before.large.get(file) !== after.large.get(file),
  );
}

function describeFiles(root: string, files: string[]): string {
  return files.map((file) => path.relative(root, file)).join(", ");
}

/** Describes an agent that isn't on this computer, which could be installed to use it. */
function getMissingInfo(agent: Agent): AgentInfo {
  return {
    id: agent.id,
    name: agent.name,
    defaultConfigDirectory: null,
    details: null,
    commandsNote: null,
    accountName: null,
    apiKey: null,
    problem: `${agent.name} isn’t installed. Install it from ${agent.installUrl}, then try again.`,
    isInstalled: false,
  };
}

/**
 * Returns the environment for an agent to run in, which is where it's told which settings to use,
 * along with whatever else its command needs, like an API key.
 */
function getEnvironment(
  agent: Agent,
  configDirectory: string,
  { environment }: Exchange<unknown>,
): NodeJS.ProcessEnv {
  if (configDirectory === "") {
    return { ...process.env, ...environment };
  }
  const directory = expandHome(configDirectory);
  const isDefault = directory === path.join(homedir(), agent.defaultConfigDirectory);
  // Agents can keep things elsewhere unless this is set, so setting it to the default isn't the same
  return {
    ...process.env,
    [agent.configVariable]: isDefault ? undefined : directory,
    ...environment,
  };
}

/** Returns where the agent's own skill for Presenter.js is, if it's installed. */
function findInstalledSkills(agent: Agent, configDirectory: string, root: string): string[] {
  const agentDirectory = expandHome(
    configDirectory || process.env[agent.configVariable] || `~/${agent.defaultConfigDirectory}`,
  );
  return agent
    .getSkillDirectories(agentDirectory, root)
    .map((directory) => path.join(directory, SKILL_NAME))
    .filter(existsSync);
}

function getMissingKeyProblem(agent: Agent): string {
  const name = `${PROVIDER_NAMES[agent.apiKey.provider]} API key`;
  return `Save an ${name} in Settings to use ${agent.name} with one.`;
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

/** Describes how a file changed, in a way that can be sent to the editor and saved. */
function getTurnChange(root: string, { after, before, file }: FileChange): TurnChange {
  const isText = [before, after].every(
    (contents) => contents === null || typeof contents === "string" || isUtf8(contents),
  );
  const encode = (contents: FileChange["before"]) =>
    contents === null ? null : Buffer.from(contents).toString(isText ? "utf8" : "base64");
  return {
    file: path.relative(root, file),
    before: encode(before),
    after: encode(after),
    encoding: isText ? "utf8" : "base64",
  };
}

function isSameChange(a: TurnChange, b: TurnChange): boolean {
  return (
    a.file === b.file && a.before === b.before && a.after === b.after && a.encoding === b.encoding
  );
}

/** Puts a change's contents back the way that they're kept in memory. */
export function getFileChange(root: string, change: TurnChange): FileChange {
  const decode = (contents: string | null) =>
    contents === null || change.encoding === "utf8" ? contents : Buffer.from(contents, "base64");
  return {
    file: path.resolve(root, change.file),
    before: decode(change.before),
    after: decode(change.after),
  };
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

/** Says where to find the guide to Presenter.js, if the agent doesn't have its own. */
function getSkillGuidance(skillDirectory: string | null): string {
  return skillDirectory === null
    ? "If you have a skill for Presenter.js, use it."
    : `Read ${path.join(skillDirectory, "SKILL.md")} before you write any code, and what it refers to as you need it.`;
}

/** Returns what to tell agents, with a directory for anything they save if they can run commands. */
function createGuidance(
  root: string,
  libraryDirectory: string,
  skillGuidance: string,
  outputDirectory: string | null,
  canSeeSlides: boolean,
): string {
  return `
You're changing a presentation made with Presenter.js, a library for writing slides in TypeScript. The person you're helping is looking at it in a visual editor, which reloads whenever you save a file. The presentation is in ${root}, and paths that don't start with a slash are from there.

- Each message starts with what's on their screen, along with a picture of the slide. "This" usually means the selected object, or else the slide.
- A slide's \`objects\` are how it starts out. Its \`animations\` are a list of builds, which play one at a time as the presenter advances. Each build is one animation, or a list of them that play together. Build 0 is the slide before any of them.
- The build on the screen is only where they happen to be. Requests about how something looks, or about what's on the slide, usually mean the slide itself, even from a later build. Change or add animations if they ask for something to happen, like appearing, moving, or changing at some point. If an earlier build already animates what you're changing, make sure that the end result is still what they asked for.
- Keep changes small, and match how the code is already written. Use the components, constants, and theme that the presentation and its libraries already have. ${skillGuidance} The library's types are in ${libraryDirectory}.
- ${outputDirectory === null ? FILES_GUIDANCE : getCommandGuidance(outputDirectory, canSeeSlides)} Save a new file before saving anything that imports it.${canSeeSlides ? `\n- ${PICTURE_GUIDANCE}` : ""}
- Leave settings files alone, like package.json and anything named *.config.*, which you can't change and might not be able to read.
- Don't change libraries outside of the presentation unless the message says that you can. If a request needs that, say that they can turn on "Edit shared code".
- Your last message is shown in a small box as plain text. Say what you changed in a sentence or two, without code or formatting. If a request could mean very different things, ask about it instead of guessing.
`.trim();
}

const FILES_GUIDANCE =
  "You can't run commands. The editor plays what you changed as soon as you finish, so there's no " +
  "need to say that you couldn't check it. Read what you need to be sure that names, imports, and " +
  "types are right.";

const PICTURE_GUIDANCE =
  `To see a slide, use the ${PICTURE_TOOL_NAME} tool, which shows it exactly as the editor draws ` +
  "it once your changes have loaded, or why the presentation doesn't load. Use it instead of " +
  "rendering slides any other way, even if a guide says to. Look at a slide if you changed how it " +
  "looks in a way that could go wrong, like its layout, and skip that for simple changes, since " +
  "the person is waiting and sees what you changed as soon as you finish.";

function getCommandGuidance(outputDirectory: string, canSeeSlides: boolean): string {
  const rendering = canSeeSlides
    ? `Save anything that you make to check your work in ${outputDirectory}.`
    : "If you changed how something looks in a way that could go wrong, like its layout, render " +
      `only that slide and look at it, and save the images in ${outputDirectory}. Skip that for ` +
      "simple changes, since the person is waiting and the editor plays what you changed as soon " +
      "as you finish.";
  return (
    "You can run commands, but they can't use the network or change files outside of the " +
    "presentation. Don't install anything, start a server, or use Git to change anything. Check " +
    `types after changing code. ${rendering}`
  );
}

function createPrompt({ attachments, canEditSharedCode, prompt, view }: AgentRequest): string {
  const lines = [
    ...view.news,
    view.slide,
    view.build,
    `Selected: ${view.selection ?? "nothing"}`,
    ...(view.area === null
      ? []
      : [`Pointed to: ${view.area}, which is outlined in red in the picture of the slide.`]),
    ...(attachments.length === 0
      ? []
      : [
          `The person added ${attachments.length === 1 ? "an image" : `${attachments.length} images`} after the picture of the slide: ${attachments.map(({ name }) => name).join(", ")}.`,
        ]),
    ...(canEditSharedCode ? ["Libraries in this repository can be changed too."] : []),
  ];
  return `<screen>\n${lines.join("\n")}\n</screen>\n\n${prompt}`;
}
