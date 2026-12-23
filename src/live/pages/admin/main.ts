import "../../../ui/base.css";
import "./style.css";

import { h, load, plural, save } from "../../../ui/dom";
import { place, update } from "../../../ui/update";
import type { AdminInvite, AdminRooms, NewInvite } from "../../relay/admin";
import type { RoomSummary } from "../../relay/LiveRoom";

/** The relay's base, since the page is served at `<base>/admin`. */
const base = location.pathname.replace(/\/admin\/?$/, "");
const SECRET_KEY = "presenter-relay-admin:secret";
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** What `confirming` holds while deleting idle rooms waits to be confirmed. */
const IDLE = "*idle*";

const root = h("main", { class: "admin" });
document.body.append(root);

let secret = load(SECRET_KEY, true);
let data: AdminRooms | null = null;
let invites: readonly AdminInvite[] = [];
/** The room, or `invite:<id>`, whose Delete was pressed once, waiting to be confirmed. */
let confirming: string | null = null;
let idleDays = 30;
let isBusy = false;
let message: { text: string; isError: boolean } | null = null;

const EXPIRY_CHOICES: [string, number | null][] = [
  ["1 day", DAY],
  ["7 days", 7 * DAY],
  ["30 days", 30 * DAY],
  ["90 days", 90 * DAY],
  ["1 year", 365 * DAY],
  ["Never", null],
];

// Fields that are kept between draws, so that what's typed survives them
const secretField = h("input", {
  key: "secret",
  keep: true,
  class: "field",
  type: "password",
  autocomplete: "current-password",
  placeholder: "Relay secret",
  "aria-label": "Relay secret",
});
const inviteName = h("input", {
  key: "name",
  keep: true,
  class: "field",
  type: "text",
  maxLength: 60,
  placeholder: "Invitee name",
  "aria-label": "Who it's for",
});
const invitePrefix = h("input", {
  key: "prefix",
  keep: true,
  class: "field",
  type: "text",
  maxLength: 63,
  placeholder: "Any room",
  spellcheck: false,
  autocapitalize: "off",
  "aria-label": "Rooms starting with",
});
const inviteExpiry = h(
  "select",
  { key: "expiry", keep: true, class: "field", "aria-label": "Expires after" },
  EXPIRY_CHOICES.map(([label], index) => h("option", { value: String(index) }, label)),
);
inviteExpiry.value = "2";

/** An error answer from the relay. */
class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Calls the admin API with the secret, signing out if it's refused. */
async function request(path: string, method: string = "GET", body?: unknown): Promise<unknown> {
  const response = await fetch(`${base}/admin/api${path}`, {
    method,
    headers: { Authorization: `Bearer ${secret ?? ""}`, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const answer = (await response.json().catch(() => ({}))) as { error?: string };
  if (response.status === 401 || response.status === 403) {
    signOut(answer.error ?? "That isn't the relay's secret.");
    throw new RequestError("Signed out.", response.status);
  }
  if (!response.ok) {
    throw new RequestError(
      answer.error ?? `The relay answered ${response.status}.`,
      response.status,
    );
  }
  return answer;
}

/** Shows an error, unless it signed out, which already says why. */
function showError(error: unknown): void {
  if (secret !== null) {
    message = { text: (error as Error).message, isError: true };
  }
}

async function refresh(): Promise<boolean> {
  if (secret === null) {
    return false;
  }
  let isCurrent = false;
  try {
    const [rooms, list] = await Promise.all([request("/rooms"), request("/invites")]);
    data = rooms as AdminRooms;
    invites = (list as { invites: AdminInvite[] }).invites;
    isCurrent = true;
  } catch (error) {
    showError(error);
  }
  draw();
  return isCurrent;
}

/** Rooms that no presenter has used for the chosen time. */
function getIdleRooms(): RoomSummary[] {
  const now = Date.now();
  return (data?.rooms ?? []).filter(
    (room) => !room.presence.presenter && now - room.lastPresenter > idleDays * DAY,
  );
}

/** Refreshes the list before asking whether to delete a room, to say whether it's live now. */
async function confirmRoom(name: string): Promise<void> {
  message = null;
  if (await refresh()) {
    setConfirming(data?.rooms.some((room) => room.name === name) ? name : null);
  }
}

/** Refreshes the list before asking, so that the count is right. */
async function confirmIdle(): Promise<void> {
  message = null;
  if (await refresh()) {
    setConfirming(getIdleRooms().length > 0 ? IDLE : null);
  }
}

/** Deletes the idle rooms that were confirmed, apart from any that are in use again by now. */
async function deleteIdleRooms(names: readonly string[]): Promise<void> {
  if (await refresh()) {
    const idle = new Set(getIdleRooms().map((room) => room.name));
    await deleteRooms(names.filter((name) => idle.has(name)));
  }
}

/** Saves a room's data as a JSON file. */
async function download(name: string): Promise<void> {
  try {
    const room = await request(`/rooms/${encodeURIComponent(name)}`);
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(room, null, 2)], { type: "application/json" }),
    );
    const link = h("a", { href: url, download: `${name}.json` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    showError(error);
    draw();
  }
}

async function deleteRooms(names: readonly string[]): Promise<void> {
  isBusy = true;
  confirming = null;
  draw();
  let deleted = 0;
  try {
    for (const name of names) {
      try {
        await request(`/rooms/${encodeURIComponent(name)}`, "DELETE");
        deleted++;
      } catch (error) {
        // One that's already gone, like by expiring, needn't stop the rest
        if (!(error instanceof RequestError) || error.status !== 404) {
          throw error;
        }
      }
    }
    message = { text: `Deleted ${plural(deleted, "room", "rooms")}.`, isError: false };
  } catch (error) {
    showError(error);
  }
  isBusy = false;
  await refresh();
}

async function createInvite(): Promise<void> {
  const name = inviteName.value.trim();
  if (name.length === 0) {
    inviteName.focus();
    return;
  }
  const lasts = EXPIRY_CHOICES[Number(inviteExpiry.value)]?.[1] ?? null;
  const invite: NewInvite = {
    name,
    prefix: invitePrefix.value.trim(),
    expires: lasts === null ? null : Date.now() + lasts,
  };
  isBusy = true;
  draw();
  try {
    await request("/invites", "POST", invite);
    inviteName.value = "";
    invitePrefix.value = "";
    message = { text: `Made an invite for ${name}. Copy it below to send it.`, isError: false };
  } catch (error) {
    showError(error);
  }
  isBusy = false;
  await refresh();
}

async function deleteInvite(invite: AdminInvite): Promise<void> {
  isBusy = true;
  confirming = null;
  draw();
  try {
    await request(`/invites/${encodeURIComponent(invite.id)}`, "DELETE");
    message = { text: `Deleted ${invite.name}'s invite.`, isError: false };
  } catch (error) {
    showError(error);
  }
  isBusy = false;
  await refresh();
}

async function copyInvite(invite: AdminInvite): Promise<void> {
  try {
    await navigator.clipboard.writeText(invite.token);
    message = { text: `Copied ${invite.name}'s invite.`, isError: false };
    draw();
  } catch {
    // Pages served over plain HTTP can't use the clipboard
    window.prompt(`${invite.name}'s invite:`, invite.token);
  }
}

function signOut(error: string | null = null): void {
  secret = null;
  data = null;
  save(SECRET_KEY, null, true);
  message = error === null ? null : { text: error, isError: true };
  draw();
}

function setConfirming(name: string | null): void {
  const hadFocus = root.contains(document.activeElement);
  confirming = name;
  draw();
  if (name !== null && hadFocus) {
    root.querySelector<HTMLElement>(".confirm button")?.focus();
  }
}

function button(
  variant: string,
  label: string,
  onclick: () => void,
  disabled: boolean = false,
): HTMLButtonElement {
  return h(
    "button",
    { class: `button small ${variant}`, type: "button", disabled, onclick },
    label,
  );
}

function signOutButton(): HTMLButtonElement {
  return button("ghost", "Sign out", () => signOut());
}

/** Loads the page's data again after failing to. */
function retry(): void {
  message = null;
  draw();
  void refresh();
}

function messageLine(): HTMLElement | null {
  return message === null
    ? null
    : h(
        "p",
        {
          class: message.isError ? "admin-message error" : "admin-message",
          key: "message",
          role: "status",
        },
        message.text,
      );
}

function draw(): void {
  if (secret === null) {
    update(root, signInCard());
    return;
  }
  if (data === null) {
    update(
      root,
      message === null
        ? h("p", { class: "muted" }, "Loading…")
        : [
            messageLine(),
            h(
              "div",
              { class: "admin-head-actions" },
              button("secondary", "Try again", retry),
              signOutButton(),
            ),
          ],
    );
    return;
  }
  const { relay, rooms } = data;
  const now = Date.now();
  const idle = getIdleRooms();

  update(
    root,
    h(
      "header",
      { class: "admin-head" },
      h(
        "div",
        null,
        h("h1", null, "Presenter.js Relay Admin"),
        h(
          "p",
          { class: "muted small" },
          `Presenter.js ${relay.version} · protocol ${relay.protocol}`,
          // Worth knowing, since anyone can open rooms on an open relay
          relay.open ? " · open to anyone" : null,
        ),
      ),
      h(
        "div",
        { class: "admin-head-actions" },
        button("secondary", "Refresh", () => void refresh()),
        signOutButton(),
      ),
    ),
    messageLine(),
    h("h2", null, "Rooms"),
    h(
      "p",
      { class: "muted small" },
      relay.expireAfter === null
        ? "Rooms are kept until they're deleted."
        : `Rooms are deleted after ${duration(relay.expireAfter)}.`,
      relay.persistent
        ? null
        : ` This relay keeps ${relay.open ? "rooms" : "rooms and invites"} in memory, so they're lost when it restarts.`,
    ),
    rooms.length === 0
      ? h("div", { class: "card empty" }, h("p", { class: "muted" }, "No rooms."))
      : [
          h(
            "div",
            { class: "card bulk" },
            h(
              "label",
              { class: "bulk-label" },
              "Delete rooms unused for more than",
              h("input", {
                class: "field days",
                type: "number",
                min: "0",
                required: true,
                value: String(idleDays),
                "aria-label": "Days",
                onchange: (event: Event) => {
                  const field = event.target as HTMLInputElement;
                  const { valueAsNumber } = field;
                  // An empty field isn't 0 days, which would be every room
                  if (valueAsNumber >= 0) {
                    idleDays = valueAsNumber;
                  } else {
                    field.value = String(idleDays);
                  }
                  confirming = null;
                  draw();
                },
              }),
              "days",
            ),
            confirming === IDLE
              ? confirmButtons(
                  `Delete ${plural(idle.length, "room", "rooms")}?`,
                  () => void deleteIdleRooms(idle.map((room) => room.name)),
                )
              : button(
                  "secondary",
                  idle.length === 0 ? "None to delete" : `Delete ${idle.length}`,
                  () => void confirmIdle(),
                  idle.length === 0 || isBusy,
                ),
          ),
          h(
            "div",
            { class: "card table-card" },
            h(
              "table",
              null,
              h(
                "thead",
                null,
                h(
                  "tr",
                  null,
                  h("th", null, "Room"),
                  h("th", null, "Last used"),
                  h("th", { class: "number" }, "Responses"),
                  h("th", { class: "number" }, "Size"),
                  h("th", null, "Expires"),
                  h("th", null, h("span", { class: "visually-hidden" }, "Actions")),
                ),
              ),
              h(
                "tbody",
                null,
                rooms.map((room) => roomRow(room, now)),
              ),
            ),
          ),
        ],
    // An open relay lets anyone open rooms, so invites would add nothing
    relay.open ? null : invitesSection(now),
  );
}

function invitesSection(now: number): HTMLElement[] {
  return [
    h("h2", null, "Invites"),
    h(
      "p",
      { class: "muted small" },
      "An invite lets someone open rooms without the relay's secret. Invited presenters set ",
      h("code", null, "PRESENTER_RELAY_INVITE"),
      " to the invite's value.",
    ),
    h(
      "form",
      {
        class: "card invite-form",
        onsubmit: (event: Event) => {
          event.preventDefault();
          void createInvite();
        },
      },
      h("label", null, "For", place(inviteName)),
      h("label", null, "Rooms starting with", place(invitePrefix)),
      h("label", null, "Expires after", place(inviteExpiry)),
      h("button", { class: "button small", type: "submit", disabled: isBusy }, "Make invite"),
    ),
    invites.length === 0
      ? h("div", { class: "card empty" }, h("p", { class: "muted" }, "No invites."))
      : h(
          "div",
          { class: "card table-card" },
          h(
            "table",
            null,
            h(
              "thead",
              null,
              h(
                "tr",
                null,
                h("th", null, "For"),
                h("th", null, "Rooms"),
                h("th", null, "Made"),
                h("th", null, "Expires"),
                h("th", null, h("span", { class: "visually-hidden" }, "Actions")),
              ),
            ),
            h(
              "tbody",
              null,
              invites.map((invite) => inviteRow(invite, now)),
            ),
          ),
        ),
  ];
}

function inviteRow(invite: AdminInvite, now: number): HTMLElement {
  const isExpired = invite.expires !== null && invite.expires < now;
  return h(
    "tr",
    { key: invite.id },
    h("td", null, invite.name),
    h(
      "td",
      null,
      invite.prefix === "" ? "Any" : h("span", { class: "room-name" }, `${invite.prefix}…`),
    ),
    h("td", { class: "muted" }, relativeTime(invite.created, now)),
    h(
      "td",
      { class: "muted" },
      invite.expires === null ? "Never" : isExpired ? "Expired" : relativeTime(invite.expires, now),
    ),
    h(
      "td",
      { class: "actions" },
      confirming === `invite:${invite.id}`
        ? confirmButtons("Delete?", () => void deleteInvite(invite))
        : h(
            "span",
            { class: "row-actions" },
            isExpired ? null : button("ghost", "Copy", () => void copyInvite(invite)),
            button(
              "ghost danger-text",
              "Delete",
              () => setConfirming(`invite:${invite.id}`),
              isBusy,
            ),
          ),
    ),
  );
}

function roomRow(room: RoomSummary, now: number): HTMLElement {
  const { presenter, viewers } = room.presence;
  return h(
    "tr",
    { key: room.name },
    h(
      "td",
      null,
      h("span", { class: "room-name" }, room.name),
      presenter
        ? h(
            "span",
            { class: "tag success live-badge" },
            `Live · ${plural(viewers, "person", "people")}`,
          )
        : null,
    ),
    h(
      "td",
      { title: new Date(room.lastPresenter).toLocaleString() },
      presenter ? "Now" : relativeTime(room.lastPresenter, now),
    ),
    h(
      "td",
      { class: "number", title: `${room.entries} of ${room.maxEntries} entries` },
      room.responses.toLocaleString(),
    ),
    h("td", { class: "number" }, bytes(room.bytes)),
    h(
      "td",
      { class: "muted" },
      room.expires !== null ? relativeTime(room.expires, now) : presenter ? "–" : "Never",
    ),
    h(
      "td",
      { class: "actions" },
      confirming === room.name
        ? confirmButtons(presenter ? "End live room and delete?" : "Delete?", () =>
            deleteRooms([room.name]),
          )
        : h(
            "span",
            { class: "row-actions" },
            button("ghost", "Download", () => void download(room.name)),
            button("ghost danger-text", "Delete", () => void confirmRoom(room.name), isBusy),
          ),
    ),
  );
}

function confirmButtons(question: string, onDelete: () => void): HTMLElement {
  return h(
    "span",
    { class: "confirm", key: "confirm" },
    h("span", null, question),
    button("secondary", "Cancel", () => setConfirming(null)),
    button("danger", "Delete", onDelete),
  );
}

function signInCard(): HTMLElement {
  return h(
    "form",
    {
      class: "card sign-in",
      onsubmit: (event: Event) => {
        event.preventDefault();
        const value = secretField.value.trim();
        if (value.length === 0) {
          return;
        }
        secretField.value = "";
        secret = value;
        save(SECRET_KEY, value, true);
        message = null;
        draw();
        void refresh();
      },
    },
    h("h1", null, "Presenter.js Relay Admin"),
    h(
      "p",
      { class: "muted small" },
      "Sign in with the relay's secret to manage its rooms and invites.",
    ),
    messageLine(),
    place(secretField),
    h("button", { class: "button wide", type: "submit" }, "Sign in"),
  );
}

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", DAY],
  ["hour", HOUR],
  ["minute", MINUTE],
];

function relativeTime(time: number, now: number): string {
  const difference = time - now;
  for (const [unit, size] of UNITS) {
    if (Math.abs(difference) >= size) {
      return relative.format(Math.round(difference / size), unit);
    }
  }
  return difference < 0 ? "Just now" : "Soon";
}

function duration(milliseconds: number): string {
  return milliseconds >= DAY
    ? plural(Math.round(milliseconds / DAY), "day", "days")
    : plural(Math.round(milliseconds / HOUR), "hour", "hours");
}

function bytes(count: number): string {
  if (count < 1024) {
    return `${count} B`;
  }
  if (count < 1024 * 1024) {
    return `${(count / 1024).toFixed(count < 10 * 1024 ? 1 : 0)} KB`;
  }
  return `${(count / 1024 / 1024).toFixed(1)} MB`;
}

draw();
void refresh();
