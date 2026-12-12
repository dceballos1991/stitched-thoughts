// Verification without ears: renders every sound with OfflineAudioContext in
// a real browser (through the /kit page hook), prints duration, peak dBFS and
// RMS per sound, and fails on NaN, silence, clipping above -1 dBFS, or
// repeats that differ by less than 0.5 dB / render identical buffers across
// 5 renders (the randomization check). First renders are saved as WAVs under
// docs/shots/sounds/ for the founder to audition.
//
// Usage: start one dev server on port 4421 (npm run dev -- -p 4421), then
//   node scripts/sound-check.mjs
// ST_SOUND_URL overrides the page URL (default http://localhost:4421/kit).
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("/tmp/kitpw/node_modules/playwright-core");

const PAGE_URL = process.env.ST_SOUND_URL ?? "http://localhost:4421/kit";
const OUT_DIR = join(process.cwd(), "docs", "shots", "sounds");
const RENDERS = 5;
const CLIP_DBFS = -1;
const SILENT_DBFS = -70;
const MIN_RMS_RANGE_DB = 0.5;

function fmtDb(value) {
  return Number.isFinite(value) ? value.toFixed(1) : "-inf";
}

// Runs in the page: renders each sound RENDERS times, returns per-render
// stats plus the first render as a base64 WAV.
async function renderAll(names) {
  const render = window.__stRenderSound;
  if (typeof render !== "function") {
    throw new Error("window.__stRenderSound is not exposed; is the kit sound section mounted?");
  }

  const statsFor = (buffer) => {
    let peak = 0;
    let sumSq = 0;
    let count = 0;
    let nan = 0;
    let hash = 2166136261;
    for (let ch = 0; ch < buffer.numberOfChannels; ch += 1) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < data.length; i += 1) {
        const sample = data[i];
        if (Number.isNaN(sample)) nan += 1;
        peak = Math.max(peak, Math.abs(sample));
        sumSq += sample * sample;
        count += 1;
        if (ch === 0) {
          hash = Math.imul(hash ^ (Math.round(sample * 32767) & 0xffff), 16777619) >>> 0;
        }
      }
    }
    return {
      peakDb: peak > 0 ? 20 * Math.log10(peak) : -Infinity,
      rmsDb: count > 0 && sumSq > 0 ? 20 * Math.log10(Math.sqrt(sumSq / count)) : -Infinity,
      hash,
      nan,
    };
  };

  const wavBase64 = (buffer) => {
    const channels = buffer.numberOfChannels;
    const frames = buffer.length;
    const bytesPerSample = 2;
    const out = new ArrayBuffer(44 + frames * channels * bytesPerSample);
    const view = new DataView(out);
    const writeString = (offset, text) => {
      for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
    };
    writeString(0, "RIFF");
    view.setUint32(4, 36 + frames * channels * bytesPerSample, true);
    writeString(8, "WAVEfmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, channels, true);
    view.setUint32(24, buffer.sampleRate, true);
    view.setUint32(28, buffer.sampleRate * channels * bytesPerSample, true);
    view.setUint16(32, channels * bytesPerSample, true);
    view.setUint16(34, 16, true);
    writeString(36, "data");
    view.setUint32(40, frames * channels * bytesPerSample, true);
    const channelData = [];
    for (let ch = 0; ch < channels; ch += 1) channelData.push(buffer.getChannelData(ch));
    let offset = 44;
    for (let i = 0; i < frames; i += 1) {
      for (let ch = 0; ch < channels; ch += 1) {
        view.setInt16(offset, Math.max(-32768, Math.min(32767, Math.round(channelData[ch][i] * 32767))), true);
        offset += 2;
      }
    }
    const bytes = new Uint8Array(out);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  };

  const results = [];
  for (const name of names) {
    const renders = [];
    let wav = null;
    let duration = 0;
    for (let i = 0; i < 5; i += 1) {
      const buffer = await render(name);
      duration = buffer.duration;
      renders.push(statsFor(buffer));
      if (i === 0) wav = wavBase64(buffer);
    }
    results.push({ name, duration, renders, wav });
  }
  return results;
}

async function main() {
  const browser = await chromium.launch({
    executablePath: "/home/foxdi3/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome",
    headless: true,
    args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
  });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(300000);
    await page.goto(PAGE_URL, { waitUntil: "domcontentloaded", timeout: 120000 });
    await page.waitForFunction(() => Boolean(window.__stSoundEvents), null, { timeout: 120000 });
    const names = await page.evaluate(() => window.__stSoundEvents);
    if (!Array.isArray(names) || names.length === 0) {
      throw new Error("the kit page exposed no sound events");
    }
    console.log(`sound-check: ${names.length} sounds x ${RENDERS} offline renders at ${PAGE_URL}`);
    const results = await page.evaluate(renderAll, names);

    mkdirSync(OUT_DIR, { recursive: true });
    const failures = [];
    console.log(`${"sound".padEnd(20)} ${"dur".padStart(6)}  ${"peak dBFS".padStart(10)}  ${"rms dBFS".padStart(9)}  rms range`);
    for (const result of results) {
      const { name, duration, renders, wav } = result;
      writeFileSync(join(OUT_DIR, `${name}.wav`), Buffer.from(wav, "base64"));

      const peaks = renders.map((r) => r.peakDb);
      const rmss = renders.map((r) => r.rmsDb);
      const finiteRmss = rmss.filter(Number.isFinite);
      const rmsRange =
        finiteRmss.length === renders.length ? Math.max(...finiteRmss) - Math.min(...finiteRmss) : 0;

      if (renders.some((r) => r.nan > 0)) failures.push(`${name}: NaN samples`);
      if (peaks.some((p) => !Number.isFinite(p) || p < SILENT_DBFS)) failures.push(`${name}: silent`);
      if (peaks.some((p) => Number.isFinite(p) && p > CLIP_DBFS)) {
        failures.push(`${name}: clipping above ${CLIP_DBFS} dBFS (peak ${fmtDb(Math.max(...peaks))})`);
      }
      if (finiteRmss.length !== renders.length || rmsRange < MIN_RMS_RANGE_DB) {
        failures.push(
          `${name}: randomization too weak (RMS range ${rmsRange.toFixed(2)} dB across ${RENDERS} renders)`,
        );
      }
      if (new Set(renders.map((r) => r.hash)).size === 1) {
        failures.push(`${name}: identical buffers across ${RENDERS} renders`);
      }

      console.log(
        `${name.padEnd(20)} ${duration.toFixed(2).padStart(5)}s  ${fmtDb(peaks[0]).padStart(10)}  ${fmtDb(rmss[0]).padStart(9)}  ${rmsRange.toFixed(2)} dB`,
      );
    }

    console.log(`\nWAVs written to ${OUT_DIR}`);
    if (failures.length > 0) {
      console.error(`\nsound-check: FAIL (${failures.length})`);
      for (const failure of failures) console.error(`  - ${failure}`);
      process.exitCode = 1;
      return;
    }
    console.log(`sound-check: PASS (${results.length} sounds, no NaN, silence, clipping, or flat repeats)`);
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(`sound-check: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
