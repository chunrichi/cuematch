import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = 4181;
if (!fs.existsSync(path.join(root, "dist/index.html"))) {
  console.error("dist/index.html missing. Run npm run build first.");
  process.exit(1);
}
const server = spawn(process.execPath, [path.join(root, "scripts/serve.mjs")], {
  cwd: root,
  env: { ...process.env, PORT: String(port) },
  stdio: ["ignore", "pipe", "pipe"],
});
server.stdout.on("data", (d) => process.stdout.write("[serve] " + d));
server.stderr.on("data", (d) => process.stderr.write("[serve] " + d));
const stop = () => { try { server.kill("SIGTERM"); } catch {} };
process.on("exit", stop);

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch("http://127.0.0.1:" + port + "/"); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("static server did not start");
}

const failures = [];
const external = new Set();
const errors = [];
function check(condition, message) {
  if (condition) console.log("  ok  " + message);
  else { failures.push(message); console.log("  FAIL " + message); }
}

await waitForServer();
const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  headless: true,
  args: ["--no-first-run", "--enable-unsafe-webgpu", "--autoplay-policy=no-user-gesture-required"],
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!["127.0.0.1", "localhost"].includes(url.hostname) && !url.protocol.startsWith("blob") && !url.protocol.startsWith("data")) external.add(request.url());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    const text = message.text();
    if (message.type() === "error" && !text.includes("VerifyEachNodeIsAssignedToAnEp") && !text.includes("Unable to add response")) errors.push(text);
  });

  await page.goto("http://127.0.0.1:" + port + "/", { waitUntil: "networkidle" });
  check(await page.evaluate(() => crossOriginIsolated), "cross-origin isolation");
  await page.locator("#meeting-title").fill("验收 · 本地会议");
  await page.locator('input[type="file"]').first().setInputFiles(path.join(root, "qa/fixtures/chinese-meeting.wav"));
  await page.waitForSelector(".meeting-page", { timeout: 240000 });
  check((await page.locator(".meeting-title-input").inputValue()).includes("验收"), "typed title preserved");
  check((await page.locator(".turns .turn").count()) > 0, "transcript turns rendered");
  check((await page.locator(".speaker-filter button").count()) >= 3, "multiple speakers detected");
  await page.locator('.transcript-panel input[type="file"]').setInputFiles(path.join(root, "qa/fixtures/teams-names.vtt"));
  await page.waitForTimeout(900);
  check((await page.locator(".layer-chip").count()) > 0, "Teams layer applied");
  const downloadPromise = page.waitForEvent("download");
  await page.locator(".export-wrap > .secondary-button").click();
  await page.locator(".export-menu button").first().click();
  const download = await downloadPromise;
  check(download.suggestedFilename().endsWith(".md"), "Markdown export downloads");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no mobile horizontal overflow");
  await page.waitForTimeout(1200);
  await page.reload({ waitUntil: "networkidle" });
  const restore = page.getByRole("button", { name: /打开上次会议/ });
  check((await restore.count()) === 1, "saved session offered after reload");
  await restore.click();
  await page.waitForSelector(".meeting-page", { timeout: 10000 });
  check((await page.locator(".meeting-title-input").inputValue()).includes("验收"), "saved meeting restored");
  check(external.size === 0, "no external network requests");
  check(errors.length === 0, "no page or console errors");
  if (external.size) console.log("external:", [...external]);
  if (errors.length) console.log("errors:", errors);
} finally {
  await browser.close();
  stop();
}
if (failures.length) {
  console.error("FAILED: " + failures.join(" | "));
  process.exit(1);
}
console.log("PASS");
