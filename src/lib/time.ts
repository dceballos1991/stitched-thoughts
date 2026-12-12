// Shared time helpers (plan 02a, R8/S7, D-37). Every public timestamp is
// stored truncated to the minute; serialisation and analytics buckets use
// these helpers so no plan keeps its own copy. Inputs are never mutated.

/** Copy of `input` with seconds and milliseconds zeroed. */
export function truncateToMinute(input: Date): Date {
  const copy = new Date(input.getTime());
  copy.setUTCSeconds(0, 0);
  return copy;
}

/** True when `input` sits exactly on a minute boundary. Invalid dates are false. */
export function isMinuteTruncated(input: Date): boolean {
  return (
    !Number.isNaN(input.getTime()) &&
    input.getUTCSeconds() === 0 &&
    input.getUTCMilliseconds() === 0
  );
}

/** Copy of `input` truncated to the hour (plan 13's PostHog timestamp override). */
export function hourBucket(input: Date): Date {
  const copy = new Date(input.getTime());
  copy.setUTCMinutes(0, 0, 0);
  return copy;
}
