// Word garden session timer (W12): pure clock arithmetic, no React.
// The timer starts on the first keystroke and pauses after ~60s idle:
// time past the idle allowance is never counted, and writing again
// opens a fresh running segment. All instants are epoch ms.

/** Idle allowance before the timer rests, in ms. */
export const GARDEN_IDLE_MS = 60_000;

export type GardenTimer = {
  /** ms banked from finished segments */
  bankedMs: number;
  /** instant the running segment opened; null before the first keystroke */
  segmentStart: number | null;
  /** instant of the last keystroke; null before the first */
  lastActivity: number | null;
};

export function newGardenTimer(): GardenTimer {
  return { bankedMs: 0, segmentStart: null, lastActivity: null };
}

/** The running segment's counted end at `now`: idle time past the allowance rests. */
function segmentEnd(timer: GardenTimer, now: number): number {
  if (timer.segmentStart === null || timer.lastActivity === null) {
    return now;
  }
  return Math.min(now, timer.lastActivity + GARDEN_IDLE_MS);
}

/** Elapsed counted ms at `now`. Before the first keystroke this is 0. */
export function gardenTimerElapsed(timer: GardenTimer, now: number): number {
  if (timer.segmentStart === null) {
    return timer.bankedMs;
  }
  return timer.bankedMs + Math.max(0, segmentEnd(timer, now) - timer.segmentStart);
}

/** Record a keystroke at `now`, starting the timer or banking a rested segment. */
export function gardenTimerActivity(timer: GardenTimer, now: number): GardenTimer {
  if (timer.segmentStart === null) {
    return { bankedMs: timer.bankedMs, segmentStart: now, lastActivity: now };
  }
  if (timer.lastActivity !== null && now - timer.lastActivity > GARDEN_IDLE_MS) {
    return {
      bankedMs: timer.bankedMs + Math.max(0, timer.lastActivity + GARDEN_IDLE_MS - timer.segmentStart),
      segmentStart: now,
      lastActivity: now,
    };
  }
  return { ...timer, lastActivity: now };
}

/** m:ss for a counted duration; minutes run past 59 rather than wrapping. */
export function formatGardenTimer(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** Minutes and seconds of a counted duration, for the two rolling values. */
export function gardenTimerParts(elapsedMs: number): { minutes: number; seconds: number } {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  return { minutes: Math.floor(totalSeconds / 60), seconds: totalSeconds % 60 };
}
