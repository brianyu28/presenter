import pages from "virtual:presenter-live-pages";

import { RelayRoute } from "./routes";

/** A page that a relay serves, in a form any platform can send. */
export interface RelayPage {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-cache",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'self' ws: wss:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

const HOME_PAGE = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Presenter.js relay</title></head>
<body style="font-family: system-ui, sans-serif; max-width: 32rem; margin: 4rem auto; padding: 0 1rem; line-height: 1.5">
<h1 style="font-size: 1.25rem">Presenter.js relay</h1>
<p>This relay connects a presentation's audience and remote control to the presenter. Scan the QR code on the presenter's slides to join.</p>
</body>
</html>`;

/** Returns the page for one of a relay's paths, other than its socket. */
export function relayPage(route: RelayRoute): RelayPage {
  const body =
    route.kind === "audience" || route.kind === "remote" || route.kind === "admin"
      ? pages[route.kind]
      : HOME_PAGE;
  return { status: 200, headers: HEADERS, body };
}

/** The page for paths that a relay doesn't serve. */
export const NOT_FOUND_PAGE: RelayPage = {
  status: 404,
  headers: { "Content-Type": "text/plain; charset=utf-8" },
  body: "Not found",
};
