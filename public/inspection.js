import {
  PRESETS,
  actionButton,
  addressLink,
  byId,
  copyValue,
  curlFor,
  element,
  fmtNumber,
  hasNumber,
  icon,
  isAddress,
  link,
  money,
  readJson,
  statusChip,
  trustedSource,
  utc,
} from "./ui.js";

const dialog = byId("inspection-dialog");
const body = byId("inspection-body");
const input = byId("token-address");
let currentRequest;

function readout(label, value) {
  const cell = element("div", "readout-cell");
  const dd = element("dd");
  if (value instanceof Node) dd.append(value);
  else dd.textContent = value ?? "Unavailable";
  cell.append(element("dt", "", label), dd);
  return cell;
}

function section(title, glyph) {
  const area = element("section", "drawer-section");
  const header = element("h3");
  header.append(icon(glyph), title);
  area.append(header);
  return area;
}

function taxRate(bps) {
  return hasNumber(bps) ? fmtNumber(Number(bps) / 100) + "%" : "Unavailable";
}

function observedAddress(address, status) {
  if (isAddress(address)) return addressLink(address);
  return (
    {
      reverted: "Getter reverted",
      empty: "Empty response",
      invalid: "Unexpected response",
      unavailable: "RPC unavailable",
    }[status] || "Unresolved"
  );
}

function tokenAmount(value) {
  if (value === null || value === undefined || value === "") return "Unavailable";
  const raw = String(value);
  const match = /^(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) return raw;
  const fraction = (match[2] || "").replace(/0+$/, "");
  return BigInt(match[1]).toLocaleString("en-US") + (fraction ? "." + fraction : "");
}

function showRisk(risk) {
  const area = section("Flap readiness & risk", "scan");
  const panel = element("div", "risk-panel");
  const grade = element("div", "risk-score");
  const top = element("div", "risk-top");
  const complete = hasNumber(risk.score);
  const number = element("strong", "risk-number", complete ? fmtNumber(risk.score) : "Incomplete");
  if (complete) number.append(element("small", "", "/ " + fmtNumber(risk.maxScore)));
  const caption = complete
    ? "Readiness score"
    : hasNumber(risk.observedPoints)
      ? fmtNumber(risk.observedPoints) + " observed points"
      : "Evidence incomplete";
  top.append(number, element("span", "risk-caption", caption));
  grade.append(top);
  if (complete && Number(risk.maxScore) > 0) {
    const bar = element("progress");
    bar.max = Number(risk.maxScore);
    bar.value = Number(risk.score);
    bar.setAttribute("aria-label", "Flap readiness score");
    grade.append(bar);
  }
  panel.append(grade);
  for (const check of risk.checks || []) {
    const row = element("div", "check-row");
    const header = element("div", "check-head");
    const name = element("span", "check-name");
    const signal = check.status === "pass" ? "good" : check.status === "watch" ? "watch" : "";
    name.append(element("span", "status-dot " + signal), check.label);
    const points =
      check.status === "unknown"
        ? "?/" + fmtNumber(check.maxPoints)
        : hasNumber(check.points)
          ? fmtNumber(check.points) + "/" + fmtNumber(check.maxPoints)
          : "—";
    header.append(
      name,
      element("span", "check-points", String(check.status || "unknown").toUpperCase() + " · " + points),
    );
    row.append(header, element("p", "", check.detail));
    panel.append(row);
  }
  area.append(panel);
  return area;
}

function marketPanel(market) {
  const fragment = document.createDocumentFragment();
  const metrics = element("div", "metric-grid");
  for (const [title, value] of [
    ["Price / USD", money(market.priceUsd, true)],
    ["Liquidity", money(market.liquidityUsd)],
    ["24h volume", money(market.volume24hUsd)],
  ]) {
    const metric = element("div", "metric");
    metric.append(element("span", "metric-label", title), element("strong", "", value));
    metrics.append(metric);
  }
  const venue = element("div", "snapshot-venue");
  const venueText = [];
  if (market.status === "found") {
    venueText.push(market.venue || "BSC pair");
    if (hasNumber(market.pairAgeHours)) {
      const age = Number(market.pairAgeHours);
      venueText.push(
        (age >= 48 ? fmtNumber(Math.floor(age / 24)) + " days" : fmtNumber(Math.floor(age)) + " h") +
          " pair age",
      );
    }
  } else {
    venueText.push(market.status === "no-pair" ? "No matching BSC pair" : "Market data unavailable");
  }
  const text = element("span", "", venueText.join(" · "));
  if (hasNumber(market.pairCreatedAt)) text.title = "Pair created " + utc(market.pairCreatedAt);
  venue.append(text);
  const url = trustedSource(market.url, ["dexscreener.com", "www.dexscreener.com"]);
  if (url) venue.append(link(url, "DEX Screener", "text-link", true));
  else venue.append(element("span", "muted", "DEX Screener"));
  fragment.append(metrics, venue);
  return fragment;
}

function renderInspection(data) {
  const token = data.token || {};
  const tax = data.tax || {};
  const contract = data.contract || {};
  const observations = data.observations || {};
  const area = element("div");
  area.dataset.inspectionState = "ready";
  const timing = element("div", "observation-line");
  timing.append(
    statusChip(data.stale ? "Cached observation" : "BSC mainnet", data.stale ? "stale" : "good"),
    element("span", "", "Block #" + fmtNumber(data.blockNumber)),
  );
  const identity = element("div", "token-identity");
  const heading = element("h2", "", token.symbol || token.name || "Token contract");
  heading.id = "inspection-title";
  identity.append(heading);
  if (token.name && token.name !== token.symbol) identity.append(element("p", "token-name", token.name));
  const addressLine = element("div", "address-caption");
  const tools = element("div", "symbol-tools");
  for (const [label, glyph, value] of [
    ["Copy cURL", "terminal", curlFor(data.address)],
    ["Copy JSON", "copy", JSON.stringify(data, null, 2)],
  ]) {
    tools.append(actionButton(label, glyph, (event) => copyValue(value, event.currentTarget)));
  }
  addressLine.append(addressLink(data.address, true), tools);
  identity.append(addressLine);
  area.append(timing, identity, marketPanel(data.market || {}));

  const facts = section("On-chain snapshot", "block");
  const cells = element("dl", "readout-grid");
  const taxLabel =
    {
      verified: "Verified Flap tax evidence",
      "non-tax": "Non-tax token",
      unconfirmed: "Unconfirmed",
      unknown: "Unavailable",
    }[tax.status] || "Unavailable";
  const buy = tax.buyTaxBps;
  const sell = tax.sellTaxBps;
  const directional = hasNumber(buy) || hasNumber(sell);
  const proxy =
    {
      erc1167: "ERC-1167 clone",
      eip1967: "EIP-1967 slot populated",
      unobserved: "No recognized pattern",
      unknown: "Unavailable",
    }[contract.proxyKind] || "Unavailable";
  cells.append(
    readout("Token decimals", fmtNumber(token.decimals)),
    readout("Total supply · tokens", tokenAmount(token.totalSupplyFormatted)),
    readout(
      directional ? "Configured tax · buy / sell" : "Configured tax rate",
      directional ? taxRate(buy) + " / " + taxRate(sell) : taxRate(tax.rateBps),
    ),
    readout("Flap tax signals", contract.taxFingerprint || taxLabel),
    readout(
      "Contract bytecode",
      hasNumber(contract.codeBytes) ? fmtNumber(contract.codeBytes) + " bytes" : null,
    ),
    readout("Proxy pattern", proxy),
  );
  facts.append(cells);
  const evidence = element("details", "drawer-details");
  const sources = element("dl", "readout-grid");
  sources.append(
    readout("Buy tax source", tax.buyRateSource),
    readout("Sell tax source", tax.sellRateSource),
    readout("Rate source", tax.rateSource),
    readout("Origin source", tax.portalSource),
  );
  evidence.append(element("summary", "", "Tax getter evidence"), sources);
  facts.append(evidence);
  area.append(facts, showRisk(data.risk || {}));

  const references = section("Contract references", "layers");
  const refs = element("dl", "readout-grid");
  refs.append(
    readout(
      "Implementation",
      contract.proxyKind === "unobserved"
        ? "No implementation observed"
        : observedAddress(contract.implementation, observations.implementationSlot),
    ),
    readout("Owner getter", observedAddress(contract.owner, observations.owner)),
    readout("Beneficiary getter", observedAddress(tax.beneficiary, observations.beneficiary)),
    readout("Marketing receiver", observedAddress(tax.marketingReceiver, observations.taxHelper)),
    readout("Portal evidence", addressLink(tax.portal)),
    readout(
      "7777 suffix",
      typeof contract.vanity7777 === "boolean" ? (contract.vanity7777 ? "Present" : "Absent") : null,
    ),
  );
  references.append(refs);
  if (typeof tax.evidence === "string" && tax.evidence)
    references.append(element("p", "source-note", tax.evidence));
  area.append(references);
  const notes = element("p", "source-note", "Contract snapshot · " + utc(data.asOf));
  if (data.market?.asOf) notes.append(" · Market observed " + utc(data.market.asOf));
  area.append(notes);
  const raw = element("details", "drawer-details");
  raw.append(
    element("summary", "", "Raw API response"),
    element("pre", "raw-json", JSON.stringify(data, null, 2)),
  );
  area.append(raw);
  body.replaceChildren(area);
}

function renderState(title, message, state, retry) {
  const content = element("div", "drawer-state");
  content.dataset.inspectionState = state;
  const heading = element("h2", "", title);
  heading.id = "inspection-title";
  content.append(element("span", "micro", "BSC contract inspection"), heading, element("p", "", message));
  if (retry) content.append(actionButton("Try again", "refresh", retry, "primary-button"));
  else content.append(element("div", "loading-track"));
  body.replaceChildren(content);
}

async function inspect(address) {
  currentRequest?.abort();
  const request = new AbortController();
  currentRequest = request;
  renderState("Inspecting contract…", address, "loading");
  if (!dialog.open) dialog.showModal();
  document.body.classList.add("drawer-open");
  byId("drawer-scroll").scrollTop = 0;
  try {
    const data = await readJson("/api/inspect?token=" + encodeURIComponent(address), request.signal);
    if (!request.signal.aborted) renderInspection(data);
  } catch (error) {
    if (!request.signal.aborted)
      renderState(
        "Inspection unavailable",
        error.message || "The service could not read this address.",
        "error",
        () => inspect(address),
      );
  }
}

function clearValidation() {
  byId("lookup-error").hidden = true;
  input.removeAttribute("aria-invalid");
}

export function setupInspector() {
  byId("lookup-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const address = input.value.trim();
    if (!isAddress(address)) {
      const error = byId("lookup-error");
      error.textContent =
        "Enter a BSC contract address beginning with 0x and followed by 40 hexadecimal characters.";
      error.hidden = false;
      input.setAttribute("aria-invalid", "true");
      input.focus();
      return;
    }
    clearValidation();
    inspect(address);
  });
  input.addEventListener("input", clearValidation);
  for (const button of document.querySelectorAll("[data-preset]")) {
    button.addEventListener("click", () => {
      const address = PRESETS[button.dataset.preset];
      if (!address) return;
      clearValidation();
      input.value = address;
      inspect(address);
    });
  }
  byId("close-inspection").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    const bounds = dialog.getBoundingClientRect();
    if (event.target === dialog && (event.clientX < bounds.left || event.clientX >= bounds.right))
      dialog.close();
  });
  dialog.addEventListener("close", () => {
    currentRequest?.abort();
    document.body.classList.remove("drawer-open");
  });
}
