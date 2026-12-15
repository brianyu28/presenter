import { createElement } from "../interface/dom";

/** How often times like "8 minutes ago" are brought up to date, in milliseconds */
const TIME_UPDATE_DELAY = 30_000;
const relativeFormat = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

/** Shows when something happened, like "8 minutes ago", which keeps itself up to date. */
export function createTime(time: number): HTMLElement {
  const element = createElement("time", {
    className: "relative-time",
    dateTime: new Date(time).toISOString(),
    title: new Date(time).toLocaleString(),
  });
  element.dataset["time"] = String(time);
  element.textContent = getRelativeTime(time);
  return element;
}

window.setInterval(() => {
  for (const element of document.querySelectorAll<HTMLElement>(".relative-time")) {
    element.textContent = getRelativeTime(Number(element.dataset["time"]));
  }
}, TIME_UPDATE_DELAY);

/** Writes when something happened, like "Just now", "8 minutes ago", or "Dec 12". */
function getRelativeTime(time: number): string {
  const seconds = (Date.now() - time) / 1000;
  if (seconds < 45) {
    return "Just now";
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) {
    return relativeFormat.format(-minutes, "minute");
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return relativeFormat.format(-hours, "hour");
  }
  const days = Math.round(hours / 24);
  if (days < 7) {
    return relativeFormat.format(-days, "day");
  }
  return new Date(time).toLocaleDateString([], { month: "short", day: "numeric" });
}
