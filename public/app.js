import { setupInspector } from "./inspection.js";
import { setupEcosystem, showEcosystemPage } from "./ecosystem.js";
import { PRESETS, byId, copyValue, curlFor, element, icon } from "./ui.js";

const pages = [...document.querySelectorAll("[data-page]")];
const nav = byId("main-nav");
const menu = byId("menu-toggle");
const titles = {
  inspector: "Flap ecosystem explorer",
  factories: "Factory directory",
  pulse: "Portal pulse",
  api: "Agent API",
};

function setMenu(open) {
  nav.classList.toggle("open", open);
  menu.setAttribute("aria-expanded", String(open));
  menu.setAttribute("aria-label", open ? "Close navigation" : "Open navigation");
  menu.querySelector("use").setAttribute("href", "/icons.svg#" + (open ? "close" : "menu"));
}

function route(change = false) {
  const hash = location.hash.slice(1);
  const active = Object.hasOwn(titles, hash) ? hash : "inspector";
  for (const page of pages) {
    page.hidden = page.dataset.page !== active;
    const item = byId("nav-" + page.dataset.page);
    if (page.hidden) item.removeAttribute("aria-current");
    else item.setAttribute("aria-current", "page");
  }
  document.title = "FlapLens · " + titles[active];
  setMenu(false);
  if (change) {
    byId("workspace").focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
  showEcosystemPage(active);
}

function setupApi() {
  const curl = curlFor(PRESETS.TCC);
  byId("api-curl").textContent = curl;
  const copy = byId("copy-api-curl");
  copy.replaceChildren(icon("copy"), element("span", "", "Copy cURL"));
  copy.addEventListener("click", () => copyValue(curl, copy));
  const endpoints = [
    [
      "/api/inspect?token=…",
      "/api/inspect?token=" + PRESETS.TCC,
      "Token, tax, market and readiness evidence.",
    ],
    ["/api/factories", "/api/factories", "Core contracts and known Pool Launch apps."],
    ["/api/recent", "/api/recent", "Recent Portal and sampled tax events."],
    ["/api/health", "/api/health", "Worker status and supported chain."],
  ];
  for (const [path, href, description] of endpoints) {
    const row = element("a", "endpoint");
    row.href = href;
    row.target = "_blank";
    row.rel = "noopener";
    row.append(
      element("span", "route-method", "GET"),
      element("span", "route-path", path),
      element("span", "route-desc", description),
      icon("external"),
    );
    byId("api-routes").append(row);
  }
}

setupInspector();
setupEcosystem();
setupApi();
menu.addEventListener("click", () => setMenu(menu.getAttribute("aria-expanded") !== "true"));
nav.addEventListener("click", () => setMenu(false));
document.addEventListener("click", (event) => {
  if (!nav.contains(event.target) && !menu.contains(event.target)) setMenu(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
    setMenu(false);
    menu.focus();
  }
});
document.querySelector(".skip").addEventListener("click", (event) => {
  event.preventDefault();
  byId("workspace").focus();
});
window.addEventListener("hashchange", () => route(true));
route();
