import {
  addressLink,
  byId,
  element,
  emptyState,
  fmtNumber,
  hasNumber,
  icon,
  isAddress,
  link,
  readJson,
  statusChip,
  trustedSource,
  txLink,
  utc,
} from "./ui.js";

const sources = ["flap.sh", "www.flap.sh", "docs.flap.sh", "bscscan.com"];
const pending = new Map();
const snapshots = new Map();

function sourceLink(source, text) {
  const safe = trustedSource(source, sources);
  return safe ? link(safe, text, "text-link", true) : null;
}

function statusText(data, success) {
  if (data.stale) return ["Cached observation", "stale"];
  if (data.status === "ok") return [success, "good"];
  if (data.status === "partial") return ["Partial coverage", "partial"];
  return ["RPC unavailable", ""];
}

function toolbar(id, data, success) {
  const [label, state] = statusText(data, success);
  const chip = byId(id);
  chip.textContent = label;
  chip.className = "status-chip " + state;
  chip.title = "Observation · " + utc(data.asOf);
}

function observedWindow(from, to) {
  return hasNumber(from) && hasNumber(to)
    ? "#" + fmtNumber(from) + " – #" + fmtNumber(to)
    : "Window unavailable";
}

function deployed(code) {
  if (code.status === "deployed") return ["Code present", "deployed"];
  if (code.status === "no-code") return ["No bytecode", "watch"];
  return ["Code unavailable", ""];
}

function codeLabel(code) {
  return hasNumber(code.codeBytes) ? fmtNumber(code.codeBytes) + " bytes" : "Code unavailable";
}

function renderFactory(data) {
  toolbar("factory-status", data, "Contracts observed");
  byId("factory-block").textContent = hasNumber(data.blockNumber)
    ? "Block #" + fmtNumber(data.blockNumber)
    : "Block unavailable";
  const fragment = document.createDocumentFragment();
  fragment.append(element("h2", "subheading", "Protocol contracts"));
  const coreGrid = element("div", "core-grid");
  for (const core of data.core || []) {
    const card = element("article", "core-card");
    const head = element("div", "core-title");
    head.append(element("h3", "", core.name), statusChip(...deployed(core)));
    const facts = element("div", "core-data");
    facts.append(addressLink(core.address), element("span", "row-meta", codeLabel(core)));
    const metadata = [];
    if (core.version) metadata.push("Version " + core.version);
    if (core.saltLockFeeBnb != null) metadata.push("Salt reservation " + core.saltLockFeeBnb + " BNB");
    card.append(head, facts);
    if (metadata.length) card.append(element("p", "core-metadata", metadata.join(" · ")));
    coreGrid.append(card);
  }
  fragment.append(coreGrid);

  const apps = data.apps || [];
  const sectionHead = element("div", "section-top");
  const heading = element("h2", "subheading", "Pool Launch apps");
  heading.append(element("span", "count-label", "(" + apps.length + ")"));
  const filter = element("label", "filter-field");
  const input = element("input");
  input.type = "search";
  input.placeholder = "Filter apps";
  input.setAttribute("aria-label", "Filter launch apps by name or address");
  filter.append(icon("search"), input);
  sectionHead.append(heading, filter);
  fragment.append(sectionHead);
  const table = element("div", "directory-table");
  table.id = "factory-list";
  const labels = element("div", "directory-heading");
  for (const label of ["Launch app", "Factory / on-chain status", "Fee model"])
    labels.append(element("span", "", label));
  table.append(labels);
  const appRows = [];
  for (const app of apps) {
    const row = element("article", "directory-entry");
    row.dataset.app = app.name;
    const appTitle = element("div");
    appTitle.append(element("h3", "app-name", app.name));
    const source = sourceLink(app.source, "App source");
    if (source) appTitle.append(source);
    const contracts = element("div", "table-contracts");
    for (const item of app.contracts || []) {
      const contract = element("div");
      const addr = element("div", "table-contract");
      const code = element("span", "code-tag");
      code.append(
        element(
          "i",
          "status-dot " + (item.status === "deployed" ? "good" : item.status === "no-code" ? "watch" : ""),
        ),
        codeLabel(item),
      );
      code.title = deployed(item)[0];
      addr.append(addressLink(item.address), code);
      const enabled = item.registration?.enabled;
      const flag =
        enabled === true ? "Registry enabled" : enabled === false ? "Registry disabled" : "Registry unknown";
      const reg = element("div", "registration " + (enabled === false ? "disabled" : ""), flag);
      if (item.specVersion) reg.append(" · " + item.specVersion);
      if (hasNumber(item.registration?.floorMultiplierBps))
        reg.title =
          "Liquidity floor multiplier · " + fmtNumber(item.registration.floorMultiplierBps) + " bps";
      contract.append(addr, reg);
      contracts.append(contract);
    }
    row.append(appTitle, contracts, element("p", "fee-model", app.feeModel || "Fee terms unavailable."));
    table.append(row);
    appRows.push({
      row,
      search: [app.name, ...(app.contracts || []).map((item) => item.address)].join(" ").toLowerCase(),
    });
  }
  const noResults = element("p", "directory-no-match", "No matching launch app.");
  noResults.hidden = true;
  table.append(noResults);
  input.addEventListener("input", () => {
    const search = input.value.trim().toLowerCase();
    let matches = 0;
    for (const { row, search: text } of appRows) {
      row.hidden = !text.includes(search);
      if (!row.hidden) matches++;
    }
    noResults.hidden = matches > 0;
    heading.lastChild.textContent = "(" + matches + ")";
  });
  fragment.append(table);
  if (data.fees?.protocol) {
    const p = element("p", "source-note", data.fees.protocol + " ");
    const source = sourceLink(data.fees.source, "Protocol economics");
    if (source) p.append(source);
    fragment.append(p);
  }
  byId("factory-content").replaceChildren(fragment);
}

function renderHomeEvents(data) {
  const block = byId("network-block");
  block.textContent = hasNumber(data.blockNumber) ? "#" + fmtNumber(data.blockNumber) : "Unavailable";
  block.dataset.loaded = "true";
  block.title = (data.stale ? "Cached · " : "") + utc(data.asOf);
  const fragment = document.createDocumentFragment();
  const events = data.events || [];
  if (events.length) {
    const latest = events[0];
    const event = element("div", "mini-event");
    event.append(
      element("i", "status-dot good"),
      element("strong", "", latest.name),
      element("span", "row-meta", "#" + fmtNumber(latest.blockNumber)),
    );
    fragment.append(event);
  } else {
    const valid = data.status === "ok";
    const title = valid
      ? "No matching events in this window"
      : data.status === "partial"
        ? "No events in the available coverage"
        : "Event feed unavailable";
    const row = element("div", "mini-event");
    row.append(element("i", "status-dot " + (valid ? "good" : "watch")), element("span", "", title));
    fragment.append(row);
  }
  const coverage = data.stale ? "Cached" : data.status === "partial" ? "Partial" : "Portal";
  fragment.append(
    element("span", "summary-window", coverage + " · " + observedWindow(data.fromBlock, data.toBlock)),
  );
  byId("home-events").replaceChildren(fragment);
}

function renderPulse(data) {
  renderHomeEvents(data);
  toolbar("pulse-status", data, "Window observed");
  byId("pulse-asof").textContent = utc(data.asOf);
  const fragment = document.createDocumentFragment();
  const counts = element("div", "count-strip");
  const covered =
    hasNumber(data.fromBlock) && hasNumber(data.toBlock) ? data.toBlock - data.fromBlock + 1 : null;
  for (const [label, value] of [
    ["Chain head", data.blockNumber],
    ["Portal blocks scanned", covered],
    ["Events observed", data.status === "unavailable" ? null : (data.matchedEvents ?? data.events?.length)],
  ]) {
    const cell = element("div");
    cell.append(
      element("span", "metric-label", label),
      element("strong", "", hasNumber(value) ? fmtNumber(value) : "—"),
    );
    counts.append(cell);
  }
  fragment.append(counts);
  const head = element("div", "section-top");
  head.append(
    element("h2", "subheading", "Recent events"),
    element("span", "row-meta", observedWindow(data.fromBlock, data.toBlock)),
  );
  fragment.append(head);
  const events = data.events || [];
  if (events.length) {
    const list = element("div", "event-list");
    const col = element("div", "list-head");
    for (const name of ["Event", "Block", "Transaction"]) col.append(element("span", "", name));
    list.append(col);
    for (const evt of events) {
      const row = element("div", "event-row");
      const item = element("div");
      item.append(element("strong", "event-name", evt.name));
      if (isAddress(evt.token)) {
        const token = element("div", "event-token");
        if (evt.symbol) token.append(element("span", "", evt.symbol));
        token.append(addressLink(evt.token));
        item.append(token);
      }
      row.append(
        item,
        element("span", "row-meta", "#" + fmtNumber(evt.blockNumber)),
        txLink(evt.transactionHash),
      );
      list.append(row);
    }
    fragment.append(list);
    if (data.truncated)
      fragment.append(
        element(
          "p",
          "helper-note",
          "Showing " + events.length + " of " + fmtNumber(data.matchedEvents) + " matched events.",
        ),
      );
  } else if (data.status === "ok") {
    fragment.append(
      emptyState(
        "No matching events in this window",
        "The observed emitters returned no matching logs across the scanned blocks.",
      ),
    );
  } else if (data.status === "partial") {
    fragment.append(
      emptyState(
        "No events in the available coverage",
        "Some filters or blocks could not be read from the public RPC providers.",
      ),
    );
  } else {
    fragment.append(
      emptyState(
        "Event feed unavailable",
        "The public RPC providers could not confirm this block window. Refresh to request another observation.",
      ),
    );
  }
  if (data.coverage) {
    const coverage = data.coverage;
    fragment.append(element("h2", "subheading", "Scan coverage"));
    const rows = element("div", "coverage-rows");
    const present = { ok: "Observed", partial: "Partial", unavailable: "Unavailable" };
    for (const [label, item] of [
      ["Portal creations & migrations", coverage.portal],
      ["Sampled V1 tax payouts", coverage.tax],
    ]) {
      if (!item) continue;
      const row = element("div", "coverage-row");
      row.append(
        element("span", "", label),
        element("span", "row-meta", observedWindow(item.fromBlock, item.toBlock)),
        statusChip(present[item.status] || "Unknown", item.status === "ok" ? "good" : item.status),
      );
      rows.append(row);
    }
    fragment.append(rows);
    if (coverage.note) fragment.append(element("p", "source-note", coverage.note));
  }
  byId("pulse-content").replaceChildren(fragment);
}

async function load(type, force = false) {
  if (pending.has(type)) return pending.get(type);
  const cached = snapshots.get(type);
  if (!force && cached && Date.now() - cached.time < 30000) return;
  const factory = type === "factories";
  const button = byId(factory ? "reload-factories" : "reload-pulse");
  button.disabled = true;
  const request = (async () => {
    try {
      const data = await readJson(factory ? "/api/factories" : "/api/recent");
      if (factory) renderFactory(data);
      else renderPulse(data);
      snapshots.set(type, { time: Date.now(), data });
    } catch {
      if (cached) {
        const data = { ...cached.data, stale: true };
        if (factory) renderFactory(data);
        else renderPulse(data);
      } else {
        const unavailable = {
          status: "unavailable",
          asOf: null,
          blockNumber: null,
          fromBlock: null,
          toBlock: null,
          events: [],
        };
        if (factory) {
          toolbar("factory-status", unavailable, "");
          byId("factory-content").replaceChildren(
            emptyState("Directory unavailable", "Refresh to request the factory directory again."),
          );
        } else renderPulse(unavailable);
      }
    } finally {
      button.disabled = false;
      pending.delete(type);
    }
  })();
  pending.set(type, request);
  return request;
}

export function showEcosystemPage(page) {
  if (page === "factories") load("factories");
  if (page === "inspector" || page === "pulse") load("pulse");
}

export function setupEcosystem() {
  byId("reload-factories").addEventListener("click", () => load("factories", true));
  byId("reload-pulse").addEventListener("click", () => load("pulse", true));
}
