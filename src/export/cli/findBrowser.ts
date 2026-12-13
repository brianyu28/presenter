import { existsSync } from "fs";
import path from "path";

const MAC_APPS = ["Google Chrome", "Chromium", "Microsoft Edge", "Brave Browser"];
const LINUX_COMMANDS = [
  "google-chrome",
  "google-chrome-stable",
  "chromium",
  "chromium-browser",
  "microsoft-edge",
];
const WINDOWS_PATHS = [
  "Google/Chrome/Application/chrome.exe",
  "Microsoft/Edge/Application/msedge.exe",
];

/** Returns the path of Chrome or a similar browser, or null if there isn't one installed. */
export function findBrowser(): string | null {
  const { CHROME_PATH, PATH = "" } = process.env;
  if (CHROME_PATH) {
    return CHROME_PATH;
  }
  return getBrowserPaths(PATH).find((browserPath) => existsSync(browserPath)) ?? null;
}

function getBrowserPaths(searchPath: string): string[] {
  switch (process.platform) {
    case "darwin":
      return MAC_APPS.map((app) => `/Applications/${app}.app/Contents/MacOS/${app}`);
    case "win32":
      return ["PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA"].flatMap((name) => {
        const directory = process.env[name];
        return directory ? WINDOWS_PATHS.map((file) => path.join(directory, file)) : [];
      });
    default:
      return searchPath
        .split(path.delimiter)
        .flatMap((directory) => LINUX_COMMANDS.map((command) => path.join(directory, command)));
  }
}
