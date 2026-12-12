// Shared time helpers (R8, S23): event times are stored truncated to
// the minute, so a timestamp can never pinpoint a writer's second.
// Owned by plan 02a; plan 04 imports `truncateToMinute` from here for
// the simulator's stamps (see docs/backend/build-notes.md).

/** A copy of `input` truncated to the minute (seconds and ms zeroed). */
export function truncateToMinute(input: Date): Date {
  const copy = new Date(input.getTime());
  copy.setUTCSeconds(0, 0);
  return copy;
}

/** True when `input` already sits on a whole minute. */
export function isMinuteTruncated(input: Date): boolean {
  return input.getUTCSeconds() === 0 && input.getUTCMilliseconds() === 0;
}

/** A copy of `input` truncated to the hour. */
export function hourBucket(input: Date): Date {
  const copy = new Date(input.getTime());
  copy.setUTCMinutes(0, 0);
  copy.setUTCSeconds(0, 0);
  return copy;
}
