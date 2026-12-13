import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const base = new URL(process.argv[2] || 'http://127.0.0.1:8787').origin;
const screenshots = new URL('../screenshots/', import.meta.url);
const tcc = '0x5dca35e149721d7fa598fdb6f239f5e3e4227777';
const errors = { console: [], page: [], http: [] };
const observations = {};
await mkdir(screenshots, { recursive: true });
let browser;
try {
  browser = await chromium.launch({ headless: true });
} catch (error) {
  if (!/Executable doesn't exist/i.test(String(error))) throw error;
  browser = await chromium.launch({ channel: 'chrome', headless: true });
}

async function screen(width, height, mobile = false) {
  const context = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile,
    reducedMotion: 'reduce', locale: 'en-US',
  });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  const page = await context.newPage();
  page.setDefaultTimeout(25_000);
  page.on('console', msg => { if (msg.type() === 'error') errors.console.push(msg.text()); });
  page.on('pageerror', error => errors.page.push(error.message));
  page.on('response', response => {
    if (response.url().startsWith(base + '/') && response.status() >= 400) errors.http.push([response.status(), response.url()]);
  });
  await page.goto(base, { waitUntil: 'load' });
  await page.locator('#network-block[data-loaded="true"]').waitFor();
  assert.match(await page.locator('#network-block').innerText(), /^#[0-9,]+$/);
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator('.specimen img').evaluate(img => img.complete && img.naturalWidth > 0), true);
  await fits(page);
  return page;
}

async function fits(page) {
  assert.equal(await page.evaluate(() =>
    document.documentElement.scrollWidth <= document.documentElement.clientWidth
  ), true, 'Page exceeds the viewport width');
}

async function capture(page, filename) {
  await page.screenshot({ path: fileURLToPath(new URL(filename, screenshots)), animations: 'disabled' });
}

async function openInspection(page, activate) {
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === '/api/inspect'),
    activate(),
  ]);
  assert.equal(response.status(), 200);
  const data = await response.json();
  assert.equal(data.chainId, 56);
  assert.ok(data.blockNumber > 0 && data.contract.codeBytes > 0);
  assert.notEqual(data.stale, true);
  const drawer = page.locator('#inspection-dialog[open]');
  await drawer.locator('[data-inspection-state="ready"]').waitFor();
  assert.ok((await drawer.innerText()).includes(data.token.name));
  assert.equal(await drawer.locator('#inspection-title').innerText(), data.token.symbol);
  return data;
}

async function inspectTcc(page, activate) {
  const data = await openInspection(page, activate);
  assert.equal(data.address, tcc);
  assert.equal(data.token.name, 'Trading Card Coin');
  assert.equal(data.token.decimals, 18);
  const text = await page.locator('#inspection-dialog').innerText();
  for (const value of [
    '1,000,000,000', data.contract.codeBytes + ' bytes', data.blockNumber.toLocaleString('en-US'),
    data.market.venue, data.contract.taxFingerprint,
  ]) { assert.ok(value && text.includes(value), 'Missing live drawer field: ' + value); }
  assert.equal(data.market.status, 'found');
  assert.equal(await page.locator('#inspection-dialog .check-row').count(), 5);
  await fits(page);
  return data;
}

try {
  const desktop = await screen(1440, 900);
  await capture(desktop, '01-hero-desktop.png');
  const record = await inspectTcc(desktop, () => desktop.getByRole('button', { name: 'TCC', exact: true }).click());
  observations.desktop = record;
  await capture(desktop, '02-inspector-live.png');
  const dialog = desktop.locator('#inspection-dialog');
  const clipboard = page => page.evaluate(() => navigator.clipboard.readText());
  await dialog.getByRole('button', { name: 'Copy cURL' }).click();
  await desktop.waitForFunction(token => navigator.clipboard.readText().then(t => t.includes(token)), tcc);
  assert.ok((await clipboard(desktop)).includes(base + '/api/inspect?token=' + tcc));
  await dialog.getByRole('button', { name: 'Copy JSON' }).click();
  await desktop.waitForFunction(() => navigator.clipboard.readText().then(t => t.trimStart().startsWith('{')));
  assert.deepEqual(JSON.parse(await clipboard(desktop)), record);
  await desktop.keyboard.press('Escape');
  assert.equal(await dialog.isVisible(), false);

  observations.presets = {};
  for (const name of ['EIDOS', 'ONE', 'FTCG']) {
    const data = await openInspection(desktop, () => desktop.getByRole('button', { name, exact: true }).click());
    assert.equal(data.token.symbol, name);
    observations.presets[name] = { block: data.blockNumber, name: data.token.name, taxBps: data.tax.rateBps };
    await desktop.locator('#close-inspection').click();
  }
  await desktop.locator('#token-address').fill('bad-address');
  await desktop.locator('#inspect-submit').click();
  assert.equal(await desktop.locator('#lookup-error').isVisible(), true);
  await desktop.locator('#token-address').fill('');

  const [factoryReply] = await Promise.all([
    desktop.waitForResponse(r => new URL(r.url()).pathname === '/api/factories'), desktop.locator('#nav-factories').click(),
  ]);
  observations.directory = await factoryReply.json();
  const rows = desktop.locator('#factory-list [data-app]');
  await rows.first().waitFor();
  assert.equal(await rows.count(), 11);
  assert.equal(await desktop.locator('#factory-list .table-contract').count(), 15);
  assert.ok(observations.directory.core.every(contract => contract.codeBytes > 0));
  await fits(desktop);
  await capture(desktop, '03-factories.png');
  const filter = desktop.getByRole('searchbox');
  await filter.fill('AgentRaise');
  assert.equal(await rows.filter({ visible: true }).count(), 1);
  await filter.fill('');
  await desktop.locator('#nav-pulse').click();
  await desktop.getByRole('heading', { name: 'Scan coverage' }).waitFor();
  await desktop.locator('#nav-api').click();
  const apiUrl = await desktop.getByRole('link', { name: 'OpenAPI schema' }).getAttribute('href');
  const spec = await (await desktop.request.get(new URL(apiUrl, base).href)).json();
  assert.equal(spec.openapi, '3.1.0');
  const guide = await desktop.request.get(base + '/llms.txt');
  assert.ok((await guide.text()).includes('/api/inspect?token='));

  const mobile = await screen(390, 844, true);
  await capture(mobile, '04-mobile.png');
  await mobile.locator('#token-address').fill(tcc);
  observations.mobile = await inspectTcc(mobile, () => mobile.locator('#inspect-submit').click());
  await mobile.locator('#close-inspection').click();
  await mobile.locator('#menu-toggle').click();
  await mobile.locator('#nav-factories').click();
  await mobile.locator('#factory-list [data-app]').first().waitFor();
  assert.equal(await mobile.locator('#menu-toggle').getAttribute('aria-expanded'), 'false');
  await fits(mobile);
  observations.pulse = await (await mobile.request.get(base + '/api/recent')).json();
  assert.ok(observations.pulse.blockNumber > 0);
  assert.ok(observations.pulse.coverage.portal.status !== 'unavailable');

  assert.deepEqual(errors, { console: [], page: [], http: [] });
  const factory = observations.directory;
  const pulse = observations.pulse;
  const contracts = factory.apps.flatMap(app => app.contracts.map(c => ({ app: app.name, ...c })));
  console.log(JSON.stringify({
    verifiedAt: new Date().toISOString(), browser: browser.version(), base, errors,
    desktop: { viewport: '1440x900', block: record.blockNumber, asOf: record.asOf, token: record.token,
      contract: record.contract, tax: record.tax, market: record.market, score: record.risk.score, rpc: record.sources.rpc },
    presets: observations.presets,
    mobile: { viewport: '390x844', block: observations.mobile.blockNumber, symbol: observations.mobile.token.symbol },
    directory: { block: factory.blockNumber, status: factory.status, core: factory.core, apps: factory.apps.length,
      deployed: contracts.filter(c => c.status === 'deployed').length,
      enabled: contracts.filter(c => c.registration.enabled === true).length,
      disabled: contracts.filter(c => c.registration.enabled === false).map(c => ({ app: c.app, address: c.address })) },
    pulse: { block: pulse.blockNumber, from: pulse.fromBlock, to: pulse.toBlock, status: pulse.status, count: pulse.matchedEvents,
      firstEvent: pulse.events[0] ?? null, coverage: pulse.coverage, providers: pulse.providers },
  }, null, 2));
} finally {
  await browser.close();
}
