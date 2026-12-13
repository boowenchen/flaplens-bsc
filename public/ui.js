export const PRESETS = Object.freeze({
  TCC: "0x5dca35e149721d7fa598fdb6f239f5e3e4227777",
  EIDOS: "0x678030f7cdad53a2283ef5cb66d7d9847b2e7777",
  ONE: "0xd865a4ad63303f815a96f0e094131d7a9d857777",
  FTCG: "0x76a7558b9395d2eefa94f2348a683bfc992f7777",
});

export const byId = (id) => document.getElementById(id);
export const isAddress = (value) => typeof value === "string" && value.length === 42 &&
  value.startsWith("0x") && /^0x[\da-f]{40}$/i.test(value);
const isTx = (value) => typeof value === "string" && /^0x[\da-f]{64}$/i.test(value);

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export function icon(name) {
  const namespace = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(namespace, "svg");
  svg.setAttribute("class", "icon");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(namespace, "use");
  use.setAttribute("href", "/icons.svg#" + name);
  svg.append(use);
  return svg;
}

export function link(href, text, className, external = false) {
  const a = element("a", className, text);
  a.href = href;
  if (external) {
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.append(icon("external"));
  }
  return a;
}

export function trustedSource(value, hosts) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && !u.username && !u.password && !u.port && hosts.includes(u.hostname)
      ? u.href
      : null;
  } catch {
    return null;
  }
}

export function shortHash(hash) {
  return hash.slice(0, 8) + "…" + hash.slice(-6);
}

export function addressLink(address, full = false) {
  if (!isAddress(address)) return element("span", "muted", "Unavailable");
  const a = link(
    "https://bscscan.com/address/" + address,
    full ? address : shortHash(address),
    "hash-link",
    true,
  );
  a.title = address;
  a.setAttribute("aria-label", "View " + address + " on BscScan");
  return a;
}

export function txLink(hash) {
  if (!isTx(hash)) return element("span", "muted", "Unavailable");
  const a = link("https://bscscan.com/tx/" + hash, shortHash(hash), "hash-link", true);
  a.title = hash;
  a.setAttribute("aria-label", "View transaction " + hash + " on BscScan");
  return a;
}

export function hasNumber(value) {
  return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
}

export function fmtNumber(value) {
  return hasNumber(value)
    ? new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }).format(Number(value))
    : "Unavailable";
}

export function money(value, price = false) {
  if (!hasNumber(value)) return "Unavailable";
  const n = Number(value);
  if (price && n > 0 && n < 1) return "$" + n.toLocaleString("en-US", { maximumSignificantDigits: 5 });
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: price ? 5 : 2,
  });
}

export function utc(value) {
  const date = value && new Date(value);
  return date && Number.isFinite(date.getTime())
    ? date.toISOString().slice(0, 19).replace("T", " ") + " UTC"
    : "Time unavailable";
}

export function statusChip(text, state = "") {
  return element("span", "status-chip " + state, text);
}

export function emptyState(title, description) {
  const box = element("div", "empty-state");
  box.append(element("strong", "", title));
  if (description) box.append(element("p", "", description));
  return box;
}

export function actionButton(label, name, onClick, className = "tool-button") {
  const button = element("button", className);
  button.type = "button";
  if (name) button.append(icon(name));
  button.append(element("span", "", label));
  button.addEventListener("click", onClick);
  return button;
}

const feedbackTimers = new WeakMap();

export async function copyValue(value, button) {
  const defaultLabel = button.dataset.copyLabel || button.textContent.trim();
  button.dataset.copyLabel = defaultLabel;
  const label = button.querySelector("span") || button;
  try {
    let copied = false;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(value);
        copied = true;
      } catch {
        /* Fall back to a selected text field. */
      }
    }
    if (!copied) {
      const field = element("textarea", "clipboard-helper");
      field.value = value;
      field.readOnly = true;
      (document.querySelector("dialog[open]") || document.body).append(field);
      field.select();
      try {
        if (!document.execCommand("copy")) throw new Error("Clipboard unavailable");
      } finally {
        field.remove();
        button.focus();
      }
    }
    label.textContent = "Copied";
    byId("copy-status").textContent = defaultLabel + " copied";
  } catch {
    label.textContent = "Copy failed";
    byId("copy-status").textContent = "Clipboard unavailable";
  }
  clearTimeout(feedbackTimers.get(button));
  feedbackTimers.set(
    button,
    setTimeout(() => {
      label.textContent = defaultLabel;
    }, 1600),
  );
}

export function curlFor(token) {
  return "curl -sS '" + location.origin + "/api/inspect?token=" + encodeURIComponent(token) + "'";
}

export async function readJson(path, signal) {
  const response = await fetch(path, { signal, headers: { Accept: "application/json" } });
  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error("The service returned an unreadable response.");
  }
  if (!response.ok)
    throw new Error(body?.error?.message || "The request failed (HTTP " + response.status + ").");
  return body;
}
