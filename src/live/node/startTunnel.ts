import { ChildProcess, spawn } from "child_process";

export interface Tunnel {
  /** The tunnel's public address, like `https://example-words.trycloudflare.com`. */
  readonly url: string;
  /** Resolves once the tunnel closes, whether or not it was stopped. */
  readonly closed: Promise<void>;
  stop(): void;
}

/** A tunnel's address, but not the one that cloudflared asks for a tunnel, which errors mention. */
const TUNNEL_URL_PATTERN = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/;
const START_TIMEOUT = 30_000;

/**
 * Starts a Cloudflare quick tunnel to a local port, which gives it a public address without an
 * account. The relay still runs on this computer; Cloudflare only forwards connections to it.
 * Needs `cloudflared` to be installed.
 */
export function startTunnel(port: number): Promise<Tunnel> {
  return new Promise((resolve, reject) => {
    let child: ChildProcess;
    try {
      child = spawn(
        "cloudflared",
        ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
    } catch (error) {
      reject(error);
      return;
    }

    let output = "";
    let isSettled = false;
    const settle = (error: Error | null, url?: string) => {
      if (isSettled) {
        return;
      }
      isSettled = true;
      clearTimeout(timer);
      if (error !== null || url === undefined) {
        child.kill();
        reject(error);
        return;
      }
      const closed = new Promise<void>((resolveClosed) =>
        child.once("exit", () => resolveClosed()),
      );
      resolve({ url, closed, stop: () => child.kill() });
    };

    const timer = setTimeout(
      () => settle(new Error(`cloudflared didn't start a tunnel in time:\n${output.slice(-2000)}`)),
      START_TIMEOUT,
    );

    const onData = (data: Buffer) => {
      if (isSettled) {
        return;
      }
      output += data.toString();
      const match = TUNNEL_URL_PATTERN.exec(output);
      if (match !== null) {
        settle(null, match[0]);
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("error", (error: NodeJS.ErrnoException) => {
      settle(
        error.code === "ENOENT"
          ? new Error(
              "Tunnels need cloudflared. Install it with `brew install cloudflared`, or see https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/",
            )
          : error,
      );
    });
    child.on("exit", (code) =>
      settle(new Error(`cloudflared stopped (exit code ${code}):\n${output.slice(-2000)}`)),
    );
  });
}
