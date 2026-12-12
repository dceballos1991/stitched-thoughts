import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Contrast guards for the ink tokens (a11y#13/#14). Browsers composite alpha
 * in gamma-encoded sRGB, so the check mixes in gamma space and measures
 * luminance contrast against every paper surface the token sits on.
 */
type Oklch = [number, number, number];

function oklchToLinear([L, C, Hdeg]: Oklch): [number, number, number] {
  const h = (Hdeg * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const luminance = ([r, g, b]: [number, number, number]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

function contrast(fg: Oklch, alpha: number, bg: Oklch): number {
  const f = oklchToLinear(fg).map(toGamma);
  const b = oklchToLinear(bg).map(toGamma);
  const mixed = f.map((v, i) => toLinear(v * alpha + (b[i] ?? 0) * (1 - alpha))) as [number, number, number];
  const hi = Math.max(luminance(mixed), luminance(oklchToLinear(bg)));
  const lo = Math.min(luminance(mixed), luminance(oklchToLinear(bg)));
  return (hi + 0.05) / (lo + 0.05);
}

function parseTheme(css: string, dark: boolean): Map<string, { color: Oklch; alpha: number }> {
  const block = dark
    ? css.slice(css.indexOf("@media (prefers-color-scheme: dark)"))
    : css.slice(css.indexOf(":root {"), css.indexOf("@media (prefers-color-scheme: dark)"));
  const out = new Map<string, { color: Oklch; alpha: number }>();
  const re = /--st-([\w-]+):\s*oklch\(([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)/g;
  for (const match of block.matchAll(re)) {
    out.set(match[1] ?? "", {
      color: [Number(match[2]), Number(match[3]), Number(match[4])],
      alpha: match[5] === undefined ? 1 : Number(match[5]),
    });
  }
  return out;
}

describe("ink token contrast (a11y#13, a11y#14)", () => {
  const css = readFileSync(join(process.cwd(), "src/styles/tokens.css"), "utf8");

  for (const dark of [false, true]) {
    it(`keeps ink-faint at ≥4.8:1 and indicators at ≥3:1 in the ${dark ? "dark" : "light"} theme`, () => {
      const theme = parseTheme(css, dark);
      const ink = theme.get("ink");
      if (!ink) throw new Error("ink token missing");
      for (const surface of ["paper", "paper-raised", "paper-sunken"]) {
        const bg = theme.get(surface);
        if (!bg) throw new Error(`${surface} token missing`);
        const faint = theme.get("ink-faint");
        if (!faint) throw new Error("ink-faint token missing");
        expect(contrast(ink.color, faint.alpha, bg.color), `ink-faint on ${surface}`).toBeGreaterThanOrEqual(4.8);
        for (const indicator of ["rule-strong", "ink-ghost"]) {
          const token = theme.get(indicator);
          if (!token) throw new Error(`${indicator} token missing`);
          expect(contrast(ink.color, token.alpha, bg.color), `${indicator} on ${surface}`).toBeGreaterThanOrEqual(3);
        }
      }
    });
  }
});
