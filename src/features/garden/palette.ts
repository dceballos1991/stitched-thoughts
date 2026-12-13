// Token readers shared by the live garden and the saved-image plates.
// Colours and font families are read from the page's own tokens at
// export time, so a plate matches the sheet around it.
import type { GardenPalette } from "./draw";

export type PlatePalette = GardenPalette & { inkFaint: string };

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function probeFamily(className: string): string {
  const probe = document.createElement("span");
  probe.className = className;
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  document.body.appendChild(probe);
  const family = getComputedStyle(probe).fontFamily.trim();
  probe.remove();
  return family;
}

/** Token colours for canvas painting, read at export time. */
export function readGardenPalette(): GardenPalette {
  return {
    ink: cssVar("--st-ink") || "black",
    seal: cssVar("--st-seal") || "red",
    paper: cssVar("--st-paper") || "white",
    rule: cssVar("--st-rule") || "gray",
  };
}

/** The faint ink token from :root (dark scheme values in dark mode). */
export function readInkFaint(): string {
  return cssVar("--st-ink-faint") || "gray";
}

/** Light paper tokens for print, probed from the .garden-plate-paper scope. */
export function readPlatePalette(): PlatePalette {
  const probe = document.createElement("span");
  probe.className = "garden-plate-paper";
  probe.style.position = "absolute";
  probe.style.visibility = "hidden";
  document.body.appendChild(probe);
  const style = getComputedStyle(probe);
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  const palette: PlatePalette = {
    paper: read("--st-paper", "white"),
    ink: read("--st-ink", "black"),
    inkFaint: read("--st-ink-faint", "gray"),
    rule: read("--st-rule", "gray"),
    seal: read("--st-seal", "red"),
  };
  probe.remove();
  return palette;
}

/** Loaded serif and mono families from the page's own utilities. */
export function readGardenFonts(): { serifFamily: string; monoFamily: string } {
  return {
    serifFamily: probeFamily("font-serif") || "serif",
    monoFamily: probeFamily("font-mono") || "monospace",
  };
}
