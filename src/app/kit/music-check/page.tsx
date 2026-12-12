"use client";

import { useEffect, useRef, useState } from "react";
import { renderMusic } from "@/ui/sound/music";

// Test page for scripts/music-check.mjs: renders 120 s of "Dorian Room"
// offline, reports peak/RMS per 10 s window, and downloads the WAV.
// Results land on window.__musicCheck for the script to read.

interface WindowStats {
  startSec: number;
  peakDb: number;
  rmsDb: number;
}

interface MusicCheckResult {
  status: "done" | "error";
  seconds: number;
  sampleRate: number;
  windows: WindowStats[];
  error?: string;
}

declare global {
  interface Window {
    __musicCheck?: MusicCheckResult;
  }
}

const SECONDS = 120;

function toDb(linear: number): number {
  return 20 * Math.log10(Math.max(linear, 1e-9));
}

function measure(buffer: AudioBuffer): WindowStats[] {
  const sr = buffer.sampleRate;
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) =>
    buffer.getChannelData(c),
  );
  const windows: WindowStats[] = [];
  for (let start = 0; start < SECONDS; start += 10) {
    const from = Math.floor(start * sr);
    const to = Math.min(buffer.length, Math.floor((start + 10) * sr));
    let peak = 0;
    let sumSq = 0;
    for (const data of channels) {
      for (let i = from; i < to; i++) {
        const v = data[i];
        const a = Math.abs(v);
        if (a > peak) peak = a;
        sumSq += v * v;
      }
    }
    const count = Math.max(1, (to - from) * channels.length);
    windows.push({ startSec: start, peakDb: toDb(peak), rmsDb: toDb(Math.sqrt(sumSq / count)) });
  }
  return windows;
}

function encodeWav(buffer: AudioBuffer): Blob {
  const sr = buffer.sampleRate;
  const frames = buffer.length;
  const channels = buffer.numberOfChannels;
  const bytesPerFrame = channels * 2;
  const dataSize = frames * bytesPerFrame;
  const out = new ArrayBuffer(44 + dataSize);
  const view = new DataView(out);
  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeText(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * bytesPerFrame, true);
  view.setUint16(32, bytesPerFrame, true);
  view.setUint16(34, 16, true);
  writeText(36, "data");
  view.setUint32(40, dataSize, true);

  const channelData = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const v = Math.max(-1, Math.min(1, channelData[c][i]));
      view.setInt16(offset, Math.round(v * 32767), true);
      offset += 2;
    }
  }
  return new Blob([out], { type: "audio/wav" });
}

export default function MusicCheckPage() {
  const started = useRef(false);
  const [result, setResult] = useState<MusicCheckResult | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      try {
        const buffer = await renderMusic(SECONDS);
        const windows = measure(buffer);
        const done: MusicCheckResult = {
          status: "done",
          seconds: SECONDS,
          sampleRate: buffer.sampleRate,
          windows,
        };
        window.__musicCheck = done;
        setResult(done);
        const blob = encodeWav(buffer);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "music-120s.wav";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      } catch (err) {
        const failed: MusicCheckResult = {
          status: "error",
          seconds: SECONDS,
          sampleRate: 0,
          windows: [],
          error: err instanceof Error ? err.message : String(err),
        };
        window.__musicCheck = failed;
        setResult(failed);
      }
    })();
  }, []);

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-4 p-6 font-mono text-meta text-ink-soft">
      <p>Dorian Room check: rendering 120 seconds offline.</p>
      {result?.status === "done" ? (
        <div className="flex flex-col gap-1">
          {result.windows.map((w) => (
            <p key={w.startSec}>
              {w.startSec}s peak {w.peakDb.toFixed(1)} dBFS rms {w.rmsDb.toFixed(1)} dBFS
            </p>
          ))}
        </div>
      ) : null}
      {result?.status === "error" ? <p>render failed: {result.error}</p> : null}
    </main>
  );
}
