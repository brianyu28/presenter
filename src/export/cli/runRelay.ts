import { randomBytes } from "crypto";
import { readFileSync } from "fs";
import { parseArgs } from "util";

import { startRelayServer } from "../../live/node/startRelayServer";
import { startTunnel } from "../../live/node/startTunnel";
import type { AdminInvite, AdminRooms, NewInvite } from "../../live/relay/admin";
import { parseDuration } from "../../live/relay/parseDuration";
import { ADMIN_API_PATH } from "../../live/relay/routes";

export const RELAY_HELP = `Usage: presenter relay [options]
       presenter relay secret
       presenter relay rooms [--url <url>]
       presenter relay delete <room>... [--url <url>]
       presenter relay delete --unused-for <time> [--yes] [--url <url>]
       presenter relay invite --name <name> [--prefix <prefix>] [--expires <time>]
                              [--url <url>]
       presenter relay invites [--url <url>]
       presenter relay revoke <invite>... [--url <url>]

Runs a relay for live presentations: phone remotes and audience responses.
Presentations connect to it with \`live: { url }\`, or PRESENTER_LIVE_URL with
the Vite plugin.

Commands:
  (none)       Run the relay
  secret       Print a new random relay secret
  rooms        List a relay's rooms, with their responses and when they were used
  delete       Delete rooms and their responses, by name or by how long they've
               been unused; without --yes, --unused-for only lists them
  invite       Make an invite on a relay, which lets someone open new rooms, and
               only those, without the secret, and print it
  invites      List a relay's invites
  revoke       Delete invites, by name or id, so they and the links to the rooms
               they opened stop working

Options for running a relay:
  -p, --port <port>      Port to listen on (default: $PORT or 8787)
  --host <address>       Address to listen on (default: 0.0.0.0)
  --data <directory>     Keep rooms in this directory, so they survive restarts
  --public-url <url>     Where phones reach the relay, if presentations connect to
                         it at a different address
  --open                 Let anyone open rooms, without a secret (default:
                         $PRESENTER_RELAY_OPEN)
  --tunnel               Open a Cloudflare quick tunnel (requires cloudflared)
  --expire-after <time>  Delete rooms this long after their presenter last left,
                         such as 30d, 12h, or never (default:
                         $PRESENTER_RELAY_EXPIRE_AFTER or 30d)

Options for managing one:
  --url <url>            The relay's address (default: $PRESENTER_LIVE_URL)
  --name <name>          Who an invite is for
  --prefix <prefix>      Rooms an invite can open must start with this
  --expires <time>       How long an invite lasts, such as 30d, 12h, or never
                         (default: 30d)
  --unused-for <time>    Delete rooms whose presenter left longer ago than this
  --yes                  Delete them, rather than only listing them

  -h, --help             Show this message

The relay's secret comes from PRESENTER_RELAY_SECRET. Opening rooms needs it, or
one of its invites, unless --open is given. To manage the relay that the
Vite plugin runs, use --url http://localhost:8787 in the presentation's folder:
its secret is read from .presenter/relay-secret.`;

/** The commands that each option applies to. Using one with another command is an error. */
const OPTION_COMMANDS: Record<string, readonly string[]> = {
  data: ["relay"],
  "expire-after": ["relay"],
  host: ["relay"],
  open: ["relay"],
  port: ["relay"],
  "public-url": ["relay"],
  tunnel: ["relay"],
  url: ["relay rooms", "relay delete", "relay invite", "relay invites", "relay revoke"],
  "unused-for": ["relay delete"],
  yes: ["relay delete"],
  expires: ["relay invite"],
  name: ["relay invite"],
  prefix: ["relay invite"],
};

/** Runs `presenter relay`, which serves a relay, makes a secret for one, or manages one. */
export async function runRelay(args: readonly string[]): Promise<void> {
  const { positionals, values } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      data: { type: "string" },
      expires: { type: "string" },
      help: { type: "boolean", short: "h" },
      host: { type: "string" },
      name: { type: "string" },
      open: { type: "boolean" },
      port: { type: "string", short: "p" },
      prefix: { type: "string" },
      "public-url": { type: "string" },
      "expire-after": { type: "string" },
      tunnel: { type: "boolean" },
      url: { type: "string" },
      "unused-for": { type: "string" },
      yes: { type: "boolean" },
    },
  });
  const [command, ...rest] = positionals;
  if (values.help) {
    console.log(RELAY_HELP);
    return;
  }
  const isManaging = isManageCommand(command);
  if (!isManaging && ((command !== undefined && command !== "secret") || rest.length > 0)) {
    throw new Error(`Unknown command: relay ${positionals.join(" ")}\n\n${RELAY_HELP}`);
  }
  const fullCommand = command === undefined ? "relay" : `relay ${command}`;
  for (const [option, commands] of Object.entries(OPTION_COMMANDS)) {
    if (values[option as keyof typeof values] !== undefined && !commands.includes(fullCommand)) {
      const names = commands.map((name) => `presenter ${name}`);
      throw new Error(`--${option} only applies to ${new Intl.ListFormat("en").format(names)}.`);
    }
  }

  if (command === "secret") {
    console.log(randomBytes(24).toString("base64url"));
    return;
  }
  const secret = process.env.PRESENTER_RELAY_SECRET?.trim() || null;
  if (isManaging) {
    await manageRelay(command, rest, values, secret);
    return;
  }

  const portText = values.port ?? process.env.PORT ?? "8787";
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`--port must be a port number, not "${portText}".`);
  }
  const publicUrl = values["public-url"] ?? null;
  if (publicUrl !== null && !/^https?:$/.test(parseUrl(publicUrl)?.protocol ?? "")) {
    throw new Error(
      `--public-url must be an address like https://example.com, not "${publicUrl}".`,
    );
  }
  const isOpen = values.open ?? process.env.PRESENTER_RELAY_OPEN?.trim() === "true";
  if (secret === null && !isOpen) {
    throw new Error(
      "Set PRESENTER_RELAY_SECRET to lock the relay (make one with `presenter relay secret`), or pass --open to let anyone use it.",
    );
  }

  const server = await startRelayServer({
    port,
    strictPort: true,
    host: values.host ?? "0.0.0.0",
    secret,
    open: isOpen,
    dataDirectory: values.data ?? null,
    publicUrl,
    expireAfter: parseOption(
      "--expire-after",
      values["expire-after"] ?? (process.env.PRESENTER_RELAY_EXPIRE_AFTER?.trim() || "30d"),
    ),
  });
  console.log(`Relay listening on port ${server.port}${isOpen ? " (open to anyone)" : ""}`);
  if (server.publicUrl !== null) {
    console.log(`Phones can reach it at ${server.publicUrl}`);
  } else if (server.networkUrl !== null) {
    console.log(`Its address on this network is ${server.networkUrl}`);
  }

  const stop = () => {
    void server.close().then(() => process.exit(0));
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  if (values.tunnel) {
    try {
      const tunnel = await startTunnel(server.port);
      process.once("exit", () => tunnel.stop());
      server.setPublicUrl(tunnel.url);
      console.log(`Tunnel open at ${tunnel.url}`);
    } catch (error) {
      await server.close();
      throw error;
    }
  }
}

const MANAGE_COMMANDS = ["rooms", "delete", "invite", "invites", "revoke"] as const;
type ManageCommand = (typeof MANAGE_COMMANDS)[number];

function isManageCommand(command: string | undefined): command is ManageCommand {
  return (MANAGE_COMMANDS as readonly (string | undefined)[]).includes(command);
}

/** Manages a relay's rooms and invites through its admin API. */
async function manageRelay(
  command: ManageCommand,
  names: readonly string[],
  values: {
    url?: string;
    "unused-for"?: string;
    yes?: boolean;
    name?: string;
    prefix?: string;
    expires?: string;
  },
  environmentSecret: string | null,
): Promise<void> {
  const url = (values.url ?? process.env.PRESENTER_LIVE_URL?.trim()) || null;
  if (url === null) {
    throw new Error("Give the relay's address with --url, or set PRESENTER_LIVE_URL.");
  }
  const parsedUrl = parseUrl(url);
  if (parsedUrl === null) {
    throw new Error(`"${url}" isn't an address like https://example.com.`);
  }
  // A relay on this computer is the Vite plugin's or one with the environment's secret. The
  // plugin's secret isn't sent to any other relay.
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(parsedUrl.hostname);
  const secrets = [isLocal ? readLocalSecret() : null, environmentSecret].filter(
    (secret) => secret !== null,
  );
  if (secrets.length === 0) {
    throw new Error("Set PRESENTER_RELAY_SECRET to the relay's secret.");
  }
  const api = async (path: string, method: string = "GET", body?: unknown): Promise<unknown> => {
    const send = (secret: string) =>
      // The relay's address may have a path of its own, like https://example.com/live
      fetch(`${url.replace(/\/+$/, "")}${ADMIN_API_PATH}${path}`, {
        method,
        headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }).catch((error: unknown) => {
        throw new Error(`Couldn't connect to ${url}.`, { cause: error });
      });
    let response = await send(secrets[0]!);
    if (response.status === 401 && secrets[1] !== undefined) {
      response = await send(secrets[1]);
    }
    const answer = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) {
      throw new Error(answer.error ?? `The relay answered ${response.status}.`);
    }
    return answer;
  };

  if (names.length > 0 && (command === "rooms" || command === "invite" || command === "invites")) {
    throw new Error(`Unknown command: relay ${command} ${names.join(" ")}\n\n${RELAY_HELP}`);
  }

  if (command === "invite") {
    if (values.name === undefined) {
      throw new Error("Give an invite a --name, like --name alice, to remember who it's for.");
    }
    const lasts = parseOption("--expires", values.expires ?? "30d");
    const request: NewInvite = {
      name: values.name,
      prefix: values.prefix ?? "",
      expires: lasts === null ? null : Date.now() + lasts,
    };
    console.log(((await api("/invites", "POST", request)) as AdminInvite).token);
    return;
  }

  if (command === "invites" || command === "revoke") {
    const { invites } = (await api("/invites")) as { invites: AdminInvite[] };
    if (command === "invites") {
      const now = Date.now();
      printTable(
        invites.map((invite) => [
          invite.id,
          invite.name,
          invite.prefix === "" ? "any room" : `rooms starting with ${invite.prefix}`,
          invite.expires === null
            ? "never expires"
            : invite.expires < now
              ? "expired"
              : `expires in ${formatAge(invite.expires - now)}`,
          invite.token,
        ]),
        "No invites.",
      );
      return;
    }
    if (names.length === 0) {
      throw new Error("Give revoke the names or ids of invites, from `presenter relay invites`.");
    }
    for (const name of names) {
      const matches = invites.filter((invite) => invite.id === name || invite.name === name);
      if (matches.length !== 1) {
        console.error(
          matches.length === 0
            ? `No invite is called ${name}.`
            : `Several invites are called ${name}, so give one's id instead.`,
        );
        process.exitCode = 1;
        continue;
      }
      await api(`/invites/${encodeURIComponent(matches[0]!.id)}`, "DELETE");
      console.log(`Revoked ${matches[0]!.name}'s invite`);
    }
    return;
  }

  if (command === "rooms") {
    const { relay, rooms } = (await api("/rooms")) as AdminRooms;
    console.log(
      `Presenter.js ${relay.version}, protocol ${relay.protocol}. ${
        relay.expireAfter === null
          ? "Rooms are kept until they're deleted."
          : `Rooms are deleted after ${formatAge(relay.expireAfter)}.`
      }`,
    );
    const now = Date.now();
    const rows = rooms.map((room) => [
      room.name,
      room.presence.presenter
        ? `live now, ${room.presence.viewers} joined`
        : now - room.lastPresenter < 60_000
          ? "just now"
          : `${formatAge(now - room.lastPresenter)} ago`,
      `${room.responses} ${room.responses === 1 ? "response" : "responses"}`,
      formatBytes(room.bytes),
    ]);
    printTable(rows, "No rooms.");
    return;
  }

  const unusedFor = values["unused-for"];
  if ((unusedFor === undefined) === (names.length === 0)) {
    throw new Error("Give delete the names of rooms, or --unused-for, like --unused-for 30d.");
  }
  let targets = [...names];
  if (unusedFor !== undefined) {
    const age = parseOption("--unused-for", unusedFor) ?? Infinity;
    const { rooms } = (await api("/rooms")) as AdminRooms;
    const now = Date.now();
    targets = rooms
      .filter((room) => !room.presence.presenter && now - room.lastPresenter > age)
      .map((room) => room.name);
    if (targets.length === 0) {
      console.log("No rooms have been unused that long.");
      return;
    }
    if (!values.yes) {
      console.log(`These rooms would be deleted:\n  ${targets.join("\n  ")}`);
      console.log("Run again with --yes to delete them.");
      return;
    }
  }
  for (const name of targets) {
    try {
      await api(`/rooms/${encodeURIComponent(name)}`, "DELETE");
      console.log(`Deleted ${name}`);
    } catch (error) {
      console.error(`Couldn't delete ${name}: ${(error as Error).message}`);
      process.exitCode = 1;
    }
  }
}

function printTable(rows: readonly string[][], empty: string): void {
  if (rows.length === 0) {
    console.log(empty);
    return;
  }
  const widths = rows[0]!.map((_, column) => Math.max(...rows.map((row) => row[column]!.length)));
  for (const row of rows) {
    console.log(
      row
        .map((cell, column) => cell.padEnd(widths[column]!))
        .join("   ")
        .trimEnd(),
    );
  }
}

/** The secret of the Vite plugin's relay, when run in a presentation's folder. */
function readLocalSecret(): string | null {
  try {
    return readFileSync(".presenter/relay-secret", "utf8").trim() || null;
  } catch {
    return null;
  }
}

function parseUrl(text: string): URL | null {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

function formatAge(milliseconds: number): string {
  const [amount, unit] =
    milliseconds >= 86_400_000
      ? [milliseconds / 86_400_000, "day"]
      : milliseconds >= 3_600_000
        ? [milliseconds / 3_600_000, "hour"]
        : [Math.max(1, milliseconds / 60_000), "minute"];
  const count = Math.round(amount);
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

function formatBytes(count: number): string {
  return count < 1024 * 1024
    ? `${Math.max(1, Math.round(count / 1024))} KB`
    : `${(count / 1024 / 1024).toFixed(1)} MB`;
}

function parseOption(option: string, text: string): number | null {
  try {
    return parseDuration(text);
  } catch {
    throw new Error(`${option} must be a time like 30d, 12h or 90m, or "never", not "${text}".`);
  }
}
