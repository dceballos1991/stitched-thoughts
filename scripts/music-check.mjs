// Verification for "Dorian Room" without ears: render 120 s offline in a
// real browser (via the /kit/music-check page), save the WAV for the
// founder, and assert the mix stays gentle.
// Owns one dev server on port 4422 (started only if none answers) and stops
// it again before exiting.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { chromium } = require("/tmp/kitpw/node_modules/playwright-core");

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 4422;
// localhost, not 127.0.0.1: Next dev blocks the HMR websocket from other
// origins, which leaves the page unhydrated and its effect never runs.
const PAGE_URL = `http://localhost:${PORT}/kit/music-check`;
const WAV_PATH = join(ROOT, "docs/shots/sounds/music-120s.wav");
const EXECUTABLE_PATH = "/home/foxdi3/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome";
const SECONDS = 120;
const PEAK_LIMIT_DB = -10;
const SILENCE_RMS_DB = -55;

const failures = [];
const fail = (msg) => failures.push(msg);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pageAnswers() {
  try {
    const res = await fetch(PAGE_URL, { signal: AbortSignal.timeout(3000) });
    return res.status < 500;
  } catch {
    return false;
  }
}

let serverChild = null;
async function ensureServer() {
  if (await pageAnswers()) {
    console.log(`music-check: dev server already answering on port ${PORT}`);
    return;
  }
  console.log(`music-check: starting dev server on port ${PORT}`);
  serverChild = spawn("npm", ["run", "dev", "--", "-p", String(PORT)], {
    cwd: ROOT,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  serverChild.stdout.on("data", (d) => process.stderr.write(`[dev] ${d}`));
  serverChild.stderr.on("data", (d) => process.stderr.write(`[dev] ${d}`));
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    if (serverChild.exitCode !== null) break;
    if (await pageAnswers()) return;
    await sleep(1000);
  }
  throw new Error("dev server did not come up on port 4422");
}

async function stopServer() {
  if (!serverChild || serverChild.exitCode !== null) return;
  const pid = serverChild.pid;
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    serverChild.kill("SIGTERM");
  }
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline && serverChild.exitCode === null) await sleep(200);
  if (serverChild.exitCode === null) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      serverChild.kill("SIGKILL");
    }
  }
  serverChild = null;
  console.log("music-check: stopped the dev server it started");
}

function decodeWavPcm16(buffer) {
  // Minimal RIFF walker for the PCM16 WAV the check page produces.
  if (buffer.toString("ascii", 0, 4) !== "RIFF" || buffer.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("not a WAV file");
  }
  let channels = 0;
  let sampleRate = 0;
  let dataStart = -1;
  let dataBytes = 0;
  let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === "fmt ") {
      const format = buffer.readUInt16LE(offset + 8);
      if (format !== 1) throw new Error(`expected PCM WAV, format=${format}`);
      channels = buffer.readUInt16LE(offset + 10);
      sampleRate = buffer.readUInt32LE(offset + 12);
    } else if (id === "data") {
      dataStart = offset + 8;
      dataBytes = size;
    }
    offset += 8 + size + (size % 2);
  }
  if (!channels || !sampleRate || dataStart < 0) throw new Error("WAV missing fmt/data chunks");
  const frames = Math.floor(dataBytes / (channels * 2));
  const samples = new Float32Array(frames * channels);
  let pos = dataStart;
  for (let i = 0; i < samples.length; i++) {
    samples[i] = buffer.readInt16LE(pos) / 32768;
    pos += 2;
  }
  return { channels, sampleRate, frames, samples };
}

const toDb = (linear) => 20 * Math.log10(Math.max(linear, 1e-9));

function measure(samples, channels, sampleRate, seconds) {
  const frames = Math.floor(samples.length / channels);
  const windows = [];
  for (let start = 0; start < seconds; start += 10) {
    const from = Math.floor(start * sampleRate) * channels;
    const to = Math.min(samples.length, Math.floor((start + 10) * sampleRate) * channels);
    let peak = 0;
    let sumSq = 0;
    for (let i = from; i < to; i++) {
      const a = Math.abs(samples[i]);
      if (a > peak) peak = a;
      sumSq += samples[i] * samples[i];
    }
    windows.push({
      startSec: start,
      peakDb: toDb(peak),
      rmsDb: toDb(Math.sqrt(sumSq / Math.max(1, to - from))),
    });
  }
  // Longest silent stretch, judged on 0.5 s sub-windows.
  let longestSilentSec = 0;
  let run = 0;
  const sub = Math.floor(sampleRate * 0.5) * channels;
  for (let from = 0; from + sub <= samples.length; from += sub) {
    let sumSq = 0;
    for (let i = from; i < from + sub; i++) sumSq += samples[i] * samples[i];
    const rmsDb = toDb(Math.sqrt(sumSq / sub));
    if (rmsDb < SILENCE_RMS_DB) {
      run += 0.5;
      if (run > longestSilentSec) longestSilentSec = run;
    } else {
      run = 0;
    }
  }
  let peak = 0;
  let clipped = 0;
  for (const s of samples) {
    const a = Math.abs(s);
    if (a > peak) peak = a;
    if (a >= 32767 / 32768) clipped++;
  }
  return { durationSec: frames / sampleRate, peakDb: toDb(peak), clipped, windows, longestSilentSec };
}

async function main() {
  await ensureServer();

  const browser = await chromium.launch({
    executablePath: EXECUTABLE_PATH,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  try {
    const page = await browser.newPage();
    page.on("console", (msg) => {
      if (msg.type() === "error") console.error(`[browser] ${msg.text()}`);
    });
    const downloadPromise = page.waitForEvent("download", { timeout: 240000 }).catch(() => null);
    await page.goto(PAGE_URL, { waitUntil: "domcontentloaded", timeout: 180000 });
    await page.waitForFunction(
      () => window.__musicCheck && window.__musicCheck.status !== undefined,
      null,
      { timeout: 240000 },
    );
    const browserResult = await page.evaluate(() => window.__musicCheck);
    if (browserResult.status !== "done") {
      throw new Error(`page render failed: ${browserResult.error ?? "unknown error"}`);
    }
    console.log("music-check: page reported per-window levels (authoritative check is the WAV below)");
    for (const w of browserResult.windows) {
      console.log(`  ${w.startSec}s peak ${w.peakDb.toFixed(1)} rms ${w.rmsDb.toFixed(1)}`);
    }

    const download = await downloadPromise;
    if (!download) throw new Error("page did not download the WAV");
    mkdirSync(dirname(WAV_PATH), { recursive: true });
    await download.saveAs(WAV_PATH);
    const downloaded = join(ROOT, "docs/shots/sounds/music-120s.wav");
    if (!existsSync(downloaded) || statSync(downloaded).size === 0) {
      throw new Error("saved WAV is missing or empty");
    }
    console.log(`music-check: saved ${WAV_PATH} (${statSync(downloaded).size} bytes)`);

    const wav = decodeWavPcm16(readFileSync(downloaded));
    const stats = measure(wav.samples, wav.channels, wav.sampleRate, SECONDS);
    console.log(`music-check: duration ${stats.durationSec.toFixed(2)}s peak ${stats.peakDb.toFixed(2)} dBFS clipped samples ${stats.clipped}`);
    console.log("music-check: window  peak dBFS  rms dBFS");
    for (const w of stats.windows) {
      console.log(`  ${String(w.startSec).padStart(3)}s    ${w.peakDb.toFixed(1).padStart(7)}  ${w.rmsDb.toFixed(1).padStart(7)}`);
    }
    console.log(`music-check: longest silent stretch ${stats.longestSilentSec.toFixed(1)}s (limit 45s)`);

    if (Math.abs(stats.durationSec - SECONDS) > 1) fail(`duration ${stats.durationSec}s != ${SECONDS}s`);
    if (!(stats.peakDb < PEAK_LIMIT_DB)) fail(`peak ${stats.peakDb.toFixed(2)} dBFS is not below ${PEAK_LIMIT_DB} dBFS`);
    if (stats.clipped > 0) fail(`${stats.clipped} clipped samples`);
    if (stats.longestSilentSec > 45) fail(`silent for ${stats.longestSilentSec}s (> 45s)`);
    for (const w of stats.windows) {
      if (w.rmsDb < SILENCE_RMS_DB) fail(`window at ${w.startSec}s is silent (rms ${w.rmsDb.toFixed(1)} dBFS)`);
    }
    if (stats.peakDb <= SILENCE_RMS_DB) fail("render is effectively silent overall");
  } finally {
    await browser.close();
  }
}

main()
  .then(async () => {
    await stopServer();
    if (failures.length) {
      console.error(`music-check: FAIL\n${failures.map((f) => `  - ${f}`).join("\n")}`);
      process.exit(1);
    }
    console.log("music-check: PASS");
  })
  .catch(async (err) => {
    console.error(`music-check: ERROR ${err instanceof Error ? err.message : err}`);
    await stopServer().catch(() => {});
    process.exit(1);
  });
