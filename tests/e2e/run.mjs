/**
 * Browser tests against a production build in demo mode (synthetic data only).
 *   npm run build && npm run e2e
 * Starts `vite preview`, drives Chromium through the main flows and fails on any
 * console error. Set E2E_URL to test an already-running site instead (e.g. a Deploy Preview).
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const PORT = 4199;
const external = process.env.E2E_URL;
const BASE = (external ?? `http://localhost:${PORT}`).replace(/\/$/, '');
const shots = process.env.E2E_SHOTS; // folder to save screenshots, optional
if (shots) mkdirSync(shots, { recursive: true });

let server;
if (!external) {
  server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe', detached: true });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('vite preview did not start')), 30000);
    server.stdout.on('data', (d) => String(d).includes(String(PORT)) && (clearTimeout(t), resolve()));
  });
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
const page = await context.newPage();
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
let passed = 0;
const failures = [];
async function step(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
    if (shots) await page.screenshot({ path: `${shots}/${String(passed).padStart(2, '0')}-${name.replace(/\W+/g, '-')}.png`, fullPage: false });
  } catch (e) {
    failures.push(name);
    console.log(`  ✗ ${name}\n    ${String(e).split('\n')[0]}`);
  }
}
const expectText = async (text) => page.getByText(text, { exact: false }).first().waitFor({ timeout: 10000 });

try {
  await step('landing page', async () => {
    await page.goto(`${BASE}/`);
    await expectText('Plan 30 years');
  });
  await step('demo entry as district user', async () => {
    await page.goto(`${BASE}/demo`);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await page.getByRole('button', { name: 'Enter as district user' }).click();
    await expectText('Northfield Unified School District');
    await expectText('Highest priority surfaces');
    await expectText('Demonstration only');
  });
  await step('facility detail', async () => {
    await page.getByRole('link', { name: 'Stadium running track' }).first().click();
    await expectText('Components and life');
    await expectText('Planned work');
    await page.goBack();
  });
  await step('scenario results', async () => {
    await page.getByRole('link', { name: 'Baseline — replace as due' }).click();
    await expectText('30-year cost of ownership');
    await page.locator('.recharts-surface').first().waitFor();
  });
  await step('timeline move with the year field, then save', async () => {
    await page.getByRole('tab', { name: '30-year timeline' }).click();
    const chip = page.locator('td button[draggable="true"]').first();
    await chip.click();
    const select = page.getByLabel('Year of work');
    const options = await select.locator('option').allTextContents();
    await select.selectOption({ index: Math.min(options.length - 1, 5) });
    await expectText('Unsaved changes');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expectText('Saved');
  });
  await step('financing and rentals edit', async () => {
    await page.getByRole('tab', { name: 'Financing' }).click();
    await page.getByRole('button', { name: 'Add loan or bond' }).click();
    await expectText('Total interest');
    await page.getByRole('tab', { name: 'Rentals' }).click();
    await page.getByLabel('Include rental income').check();
    await expectText('30-year gross');
  });
  await step('bundle two projects', async () => {
    await page.getByRole('tab', { name: /Bundles/ }).click();
    const boxes = page.locator('fieldset input[type="checkbox"]');
    const n = await boxes.count();
    if (n < 2) throw new Error(`only ${n} eligible projects`);
    await boxes.nth(0).check();
    await boxes.nth(1).check();
    await page.getByRole('button', { name: /Create bundle/ }).click();
    await page.getByRole('button', { name: 'Remove bundle' }).first().waitFor();
  });
  await step('PDF export', async () => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Board PDF' }).click()]);
    if (!dl.suggestedFilename().endsWith('.pdf')) throw new Error(dl.suggestedFilename());
  });
  await step('Excel export', async () => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Excel' }).click()]);
    if (!dl.suggestedFilename().endsWith('.xlsx')) throw new Error(dl.suggestedFilename());
  });
  await step('conflict notice when another tab saved first', async () => {
    const url = page.url();
    const other = await context.newPage();
    await other.goto(url);
    await other.getByLabel('Scenario name').fill('Changed in another tab');
    await other.getByRole('button', { name: 'Save', exact: true }).click();
    await other.getByText('Saved').first().waitFor();
    await other.close();
    await page.getByLabel('Scenario name').fill('Changed here');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expectText('Someone else saved this scenario');
    await page.getByRole('button', { name: /Load their version/ }).click();
  });
  await step('compare scenarios', async () => {
    await page.getByRole('link', { name: 'Northfield Unified School District' }).first().click();
    await page.getByRole('link', { name: 'Compare scenarios' }).click();
    await expectText('Side by side');
    await page.locator('.recharts-surface').first().waitFor();
  });
  await step('admin: publish a price revision and see the notice', async () => {
    await page.goto(`${BASE}/demo`);
    await page.getByRole('button', { name: 'Switch role' }).click();
    await page.getByRole('button', { name: 'Enter as administrator' }).click();
    await page.getByRole('link', { name: 'Admin', exact: true }).click();
    await expectText('errors');
    await page.getByRole('tab', { name: 'Price revisions' }).click();
    await page.getByRole('button', { name: 'New draft from published' }).click();
    const ta = page.getByLabel('Price book JSON');
    const json = JSON.parse(await ta.inputValue());
    json.escalationRate = 0.04;
    await ta.fill(JSON.stringify(json, null, 2));
    await page.getByRole('button', { name: 'Save draft' }).click();
    await page.getByLabel('What changed').fill('Escalation 3.5% to 4%');
    await page.getByRole('button', { name: 'Publish', exact: true }).click();
    await expectText('Published revision 4');
    await page.getByRole('link', { name: 'Districts' }).click();
    await page.getByRole('link', { name: /Northfield/ }).first().click();
    await expectText('Prices updated: revision 3 → 4');
  });
  await step('admin: access and products tabs', async () => {
    await page.getByRole('link', { name: 'Admin', exact: true }).click();
    await page.getByRole('tab', { name: 'Access' }).click();
    await expectText('facilities@northfield.example');
    await page.getByRole('tab', { name: 'Products' }).click();
    await expectText('Demo Track System A');
  });
  await step('admin: district takeoff from a Google Earth KML, then approve', async () => {
    await page.getByRole('tab', { name: 'Takeoffs' }).click();
    await page.getByRole('combobox').first().selectOption({ label: 'Northfield Unified School District (synthetic demo)' });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download Google Earth kit (.kml)' }).click()]);
    const kit = await (await import('node:fs/promises')).readFile(await dl.path(), 'utf8');
    if (!kit.includes('<name>Northfield High School</name>') || !kit.includes('Stadium turf field')) throw new Error('kit is missing campus or surface folders');
    const r = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]].map((c) => c.join(',') + ',0').join(' ');
    const img = (alt) => `&lt;img src="files/turf-${alt.startsWith('3D') ? '3d' : 'top'}.png" alt="${alt}"&gt;`;
    const kml = `<kml><Document><name>Northfield</name><Folder><name>Northfield High School</name><description>imagery: 2025-06-01</description><Folder><name>Stadium turf field</name><description>${img('3D view from the south')} ${img('Top-down view, measured')}</description><Placemark><name>Turf field</name><Polygon><outerBoundaryIs><LinearRing><coordinates>${r(-120, 45, 0.0014, 0.0005)}</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></Folder></Folder></Document></kml>`;
    // two different 1x1 PNG pictures packed in a KMZ, the way Google Earth saves them
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const { zipSync, strToU8 } = require('fflate');
    const kmz = Buffer.from(zipSync({ 'doc.kml': strToU8(kml), 'files/turf-3d.png': new Uint8Array(png), 'files/turf-top.png': new Uint8Array([...png, 0]) }));
    await page.locator('input[type=file][accept=".kml,.kmz"]').setInputFiles({ name: 'northfield.kmz', mimeType: 'application/vnd.google-earth.kmz', buffer: kmz });
    await expectText('Takeoff from northfield.kmz');
    await page.getByRole('img', { name: '3D view: 3D view from the south' }).first().waitFor();
    await page.getByRole('button', { name: 'Save 1 as proposed' }).click();
    await expectText('with 2 pictures');
    await expectText('Awaiting approval (1)');
    await page.getByRole('img', { name: 'Top-down view (measured): Top-down view, measured' }).first().waitFor();
    await expectText('Imagery: Google Earth, imagery 2025-06-01');
    await page.locator('input[type=file][aria-label="Add 3D picture"]').first().setInputFiles({ name: 'later.png', mimeType: 'image/png', buffer: Buffer.from([...png, 1, 2]) });
    await expectText('Added a 3D picture to Northfield High School');
    await page.getByRole('img', { name: '3D view: 3D view', exact: true }).first().waitFor();
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    await expectText('Approved takeoff quantities on 1 surface');
  });
  await step('live area without a database points to the demo', async () => {
    await page.goto(`${BASE}/app`);
    await expectText('demonstration');
  });
} finally {
  await browser.close();
  if (server) try { process.kill(-server.pid); } catch { server.kill(); }
}

const realErrors = errors.filter((e) => !/Failed to load resource/.test(e));
if (realErrors.length) {
  console.log('\nConsole errors:');
  for (const e of [...new Set(realErrors)]) console.log(`  ${e}`);
}
console.log(`\n${passed} passed, ${failures.length} failed`);
process.exit(failures.length || realErrors.length ? 1 : 0);
