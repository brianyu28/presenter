import { spawn } from "child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { homedir } from "os";
import path from "path";

import { ApiKeyInfo, ApiKeyProvider, PROVIDER_NAMES } from "../../shared/protocol";
import { toRecord } from "../../shared/settings";
import { EditorError } from "../EditorError";

const SERVICE = "presenter-editor";
const SECURITY = "/usr/bin/security";
/** How many of a key's last characters are shown, so that people can tell which one it is */
const ENDING_LENGTH = 4;
const MAX_KEY_LENGTH = 1000;

/** Where the system keeps secrets, which other programs can't read without asking. */
interface Keyring {
  /** Where keys are kept, as it's said to people */
  readonly name: string;
  get(account: string): Promise<string | null>;
  set(account: string, label: string, key: string): Promise<void>;
  remove(account: string): Promise<void>;
}

/**
 * Keeps API keys in the system's keyring, rather than in the settings, which people share and
 * might commit. Keys are only ever given to agents, and never sent to the editor's page.
 */
export class KeyStore {
  private readonly keyring: Keyring | null;
  /** Used when there isn't a keyring, which only the user can read */
  readonly file: string;
  private readonly keys = new Map<ApiKeyProvider, Promise<string | null>>();

  /** The service is only another name for trying this out without changing real keys. */
  constructor(hasCommand: (name: string) => boolean, service = SERVICE) {
    this.keyring =
      process.platform === "darwin" && existsSync(SECURITY)
        ? createKeychain(service)
        : process.platform === "linux" && hasCommand("secret-tool")
          ? createSecretService(service)
          : null;
    const configDirectory = process.env["XDG_CONFIG_HOME"] || path.join(homedir(), ".config");
    this.file = path.join(configDirectory, service, "keys.json");
  }

  /** Returns the key that's saved, or else the one in an environment variable, if either is. */
  async get(provider: ApiKeyProvider, variable: string): Promise<string | null> {
    return (await this.getSaved(provider)) ?? (process.env[variable] || null);
  }

  async getInfo(provider: ApiKeyProvider, variable: string): Promise<ApiKeyInfo> {
    const key = await this.getSaved(provider);
    return {
      provider,
      ending: key === null ? null : key.slice(-ENDING_LENGTH),
      variable: process.env[variable] ? variable : null,
      storage: this.keyring?.name ?? `${this.file}, which only you can read`,
    };
  }

  async set(provider: ApiKeyProvider, key: string): Promise<void> {
    checkProvider(provider);
    const trimmedKey = String(key).trim();
    // Keys are written in a command for the keychain, so they can't have quotes or spaces
    if (!/^[^\s"'\\]+$/.test(trimmedKey) || trimmedKey.length > MAX_KEY_LENGTH) {
      throw new EditorError(`That isn’t an ${PROVIDER_NAMES[provider]} API key.`);
    }
    this.keys.delete(provider);
    if (this.keyring === null) {
      this.writeFile({ ...this.readFile(), [provider]: trimmedKey });
      return;
    }
    const label = `Presenter editor: ${PROVIDER_NAMES[provider]} API key`;
    await this.keyring.set(provider, label, trimmedKey).catch((error: Error) => {
      throw new EditorError(`The key couldn’t be saved in ${this.keyring!.name}. ${error.message}`);
    });
  }

  async remove(provider: ApiKeyProvider): Promise<void> {
    checkProvider(provider);
    this.keys.delete(provider);
    await this.keyring?.remove(provider);
    if (existsSync(this.file)) {
      const keys = this.readFile();
      delete keys[provider];
      this.writeFile(keys);
    }
  }

  /** Remembers keys, since the keyring can be slow to ask. */
  private getSaved(provider: ApiKeyProvider): Promise<string | null> {
    let key = this.keys.get(provider);
    if (key === undefined) {
      key =
        this.keyring === null
          ? Promise.resolve(this.readFile()[provider] ?? null)
          : this.keyring.get(provider).catch(() => null);
      this.keys.set(provider, key);
    }
    return key;
  }

  private readFile(): Partial<Record<ApiKeyProvider, string>> {
    try {
      const keys = toRecord(JSON.parse(readFileSync(this.file, "utf8")));
      return Object.fromEntries(
        Object.entries(keys).filter(
          (entry): entry is [string, string] => typeof entry[1] === "string",
        ),
      );
    } catch {
      return {};
    }
  }

  private writeFile(keys: Partial<Record<ApiKeyProvider, string>>): void {
    if (Object.keys(keys).length === 0) {
      rmSync(this.file, { force: true });
      return;
    }
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(this.file, `${JSON.stringify(keys, null, 2)}\n`, { mode: 0o600 });
    // The mode is only used for new files
    chmodSync(this.file, 0o600);
  }
}

/** Checks a provider from a request, since it's written in a command for the keychain. */
function checkProvider(provider: string): void {
  if (!Object.hasOwn(PROVIDER_NAMES, provider)) {
    throw new EditorError(`There aren’t API keys for ${provider}.`);
  }
}

/** Uses the macOS keychain, through the command that comes with macOS. */
function createKeychain(service: string): Keyring {
  return {
    name: "the macOS keychain",
    get: async (account) => {
      try {
        const output = await run(SECURITY, [
          "find-generic-password",
          "-s",
          service,
          "-a",
          account,
          "-w",
        ]);
        return output.replace(/\n$/, "") || null;
      } catch {
        // It's an error when there isn't a key
        return null;
      }
    },
    // The command is read from its input, since its arguments can be seen by anything that's running
    set: (account, label, key) =>
      run(
        SECURITY,
        ["-i"],
        `add-generic-password -U -s "${service}" -a "${account}" -l "${label}" -w "${key}"\n`,
      ).then(() => {}),
    remove: (account) =>
      run(SECURITY, ["delete-generic-password", "-s", service, "-a", account]).then(
        () => {},
        () => {},
      ),
  };
}

/** Uses the keyring that Linux desktops have, which reads keys from its input. */
function createSecretService(service: string): Keyring {
  const attributes = (account: string) => ["service", service, "account", account];
  return {
    name: "your keyring",
    get: (account) =>
      run("secret-tool", ["lookup", ...attributes(account)]).then(
        (output) => output || null,
        () => null,
      ),
    set: (account, label, key) =>
      run("secret-tool", ["store", `--label=${label}`, ...attributes(account)], key).then(() => {}),
    remove: (account) =>
      run("secret-tool", ["clear", ...attributes(account)]).then(
        () => {},
        () => {},
      ),
  };
}

/** Runs a command, and returns what it wrote if it succeeded. */
function run(command: string, args: string[], input = ""): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    let errorOutput = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (errorOutput += chunk));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve(output) : reject(new Error(errorOutput.trim() || `${command} failed.`)),
    );
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}
