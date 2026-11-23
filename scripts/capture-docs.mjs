import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.cwd());
const OUT = path.join(root, "screenshots");
fs.mkdirSync(OUT, { recursive: true });
const executablePath = process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ["--no-first-run", "--no-default-browser-check", "--enable-unsafe-webgpu", "--autoplay-policy=no-user-gesture-required"],
});
const base = "http://127.0.0.1:5174/?shot=1";
const errors = [];

async function newPage(viewport = { width: 1440, height: 1000 }) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    const t = m.text();
    if (m.type() === "error" && !t.includes("VerifyEachNodeIsAssignedToAnEp") && !t.includes("Unable to add response")) {
      errors.push(t);
      console.log("[console.error]", t.slice(0, 400));
    }
  });
  return page;
}

async function installSyntheticDevices(page) {
  await page.addInitScript(() => {
    function makeStream(kind) {
      const canvas = document.createElement("canvas");
      canvas.width = 1280; canvas.height = 720;
      const ctx = canvas.getContext("2d");
      let t = 0;
      const draw = () => {
        t++;
        const g = ctx.createLinearGradient(0, 0, 1280, 720);
        g.addColorStop(0, "#193c32"); g.addColorStop(0.55, "#214d3e"); g.addColorStop(1, "#102d25");
        ctx.fillStyle = g; ctx.fillRect(0, 0, 1280, 720);
        ctx.fillStyle = "rgba(220,247,127,0.13)";
        for (let i = 0; i < 5; i++) ctx.fillRect(82 + i * 225, 182, 170, 92);
        ctx.fillStyle = "rgba(255,255,255,0.85)"; ctx.font = "600 27px -apple-system, sans-serif";
        ctx.fillText("Teams · 星链计划评审", 82, 95);
        ctx.fillStyle = "rgba(255,255,255,0.48)"; ctx.font = "400 18px -apple-system, sans-serif";
        ctx.fillText("Aurora 版本 · 验收讨论", 82, 128);
        ctx.fillStyle = "rgba(8,27,21,0.94)"; ctx.fillRect(205, 552, 870, 102);
        ctx.fillStyle = "#dcf77f"; ctx.font = "600 22px -apple-system, sans-serif";
        ctx.fillText("林夏", 239, 592);
        ctx.fillStyle = "white"; ctx.font = "400 22px -apple-system, sans-serif";
        ctx.fillText("我们先把验收范围收在本机可用的链路上。", 239, 628);
        requestAnimationFrame(draw);
      };
      draw();
      const video = canvas.captureStream(5).getVideoTracks()[0];
      const ac = new AudioContext();
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      gain.gain.value = 0.025;
      const dest = ac.createMediaStreamDestination();
      osc.connect(gain).connect(dest);
      osc.frequency.value = kind === "screen" ? 210 : 300;
      osc.start();
      return { video, audio: dest.stream.getAudioTracks()[0] };
    }
    navigator.mediaDevices.getDisplayMedia = async () => {
      const s = makeStream("screen");
      return new MediaStream([s.video, s.audio]);
    };
    navigator.mediaDevices.getUserMedia = async () => {
      const s = makeStream("mic");
      s.video.stop();
      return new MediaStream([s.audio]);
    };
  });
}

async function home() {
  const page = await newPage();
  await page.goto(base, { waitUntil: "networkidle" });
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(OUT, "01-home.png"), fullPage: true });
  await page.close();
}

async function setupAndRecording() {
  const page = await newPage({ width: 1440, height: 900 });
  await installSyntheticDevices(page);
  await page.goto(base, { waitUntil: "networkidle" });
  await page.locator(".source-tile .source-main").nth(0).click();
  await page.waitForTimeout(250);
  await page.locator(".source-tile .source-main").nth(1).click();
  await page.waitForTimeout(300);
  await page.getByRole("switch", { name: "画面姓名辅助" }).click();
  await page.locator("#participants").fill("我，林夏，周远，陈默");
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, "02-setup.png"), fullPage: true });
  await page.locator(".start-button").click();
  await page.waitForSelector(".recording-page");
  await page.waitForTimeout(2500);
  await page.screenshot({ path: path.join(OUT, "03-recording.png"), fullPage: true });
  await page.close();
}

async function meeting() {
  const page = await newPage({ width: 1440, height: 1000 });
  await page.goto(base, { waitUntil: "networkidle" });
  await page.locator("#meeting-title").fill("星链计划 · 上线评审");
  await page.locator('input[type="file"]').first().setInputFiles(path.join(root, "qa/fixtures/chinese-meeting.wav"));
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUT, "04-processing.png"), fullPage: true });
  await page.waitForSelector(".meeting-page", { timeout: 240000 });
  await page.locator('.transcript-panel input[type="file"]').setInputFiles(path.join(root, "qa/fixtures/teams-names.vtt"));
  await page.waitForTimeout(1200);
  // The new default is no automatic analysis; the screenshot should show that state.
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(OUT, "05-meeting.png"), fullPage: true });
  console.log("desktop overflow", await page.evaluate(() => document.documentElement.scrollWidth > innerWidth));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(OUT, "06-meeting-mobile.png"), fullPage: true });
  await page.locator(".mobile-tabs button").nth(1).click();
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(OUT, "07-summary-mobile.png"), fullPage: true });
  console.log("mobile overflow", await page.evaluate(() => document.documentElement.scrollWidth > innerWidth));
  console.log("summary", (await page.locator(".summary-panel").innerText()).slice(0, 850));
  await page.close();
}

await home();
await setupAndRecording();
await meeting();
console.log("ERRORS", errors.filter((e) => !e.includes("VerifyEachNodeIsAssignedToAnEp") && !e.includes("Unable to add response")));
await browser.close();
