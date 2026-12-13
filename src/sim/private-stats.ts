// Per-day private writing record for the simulator (wave 2, W11):
// the caller's own stitches aggregated by local day — words
// written, stitches published, threads opened. Anonymous work
// counts like named (the sim knows its own mine anonymous
// stitches, exactly as myStats does). Signed out there is no
// record. This module is sim-only and deleted with src/sim; the
// seam type lives in src/data/client.ts so no other surface can
// ever ask for another writer's days.
import { countWords, localDate } from "@/domain/rules";
import type { ClientState } from "@/domain/types";
import type { PrivateDayStats, PrivateStats } from "@/data/client";

export function computePrivateStats(
  state: ClientState,
  keepsBy: Readonly<Record<string, readonly string[]>> = {},
): PrivateStats {
  if (state.me === null) {
    return { days: [], includesAnonymous: false, keptByReaders: 0 };
  }
  const byDate = new Map<string, PrivateDayStats>();
  const readers = new Set<string>();
  for (const thread of state.threads) {
    let mine = false;
    for (const stitch of thread.stitches) {
      if (!stitch.isMine) {
        continue;
      }
      mine = true;
      const date = localDate(stitch.createdAt);
      const day = byDate.get(date) ?? { date, words: 0, stitches: 0, threadsOpened: 0 };
      day.words += countWords(stitch.text);
      day.stitches += 1;
      if (stitch.parentStitchId === null) {
        day.threadsOpened += 1;
      }
      byDate.set(date, day);
    }
    if (mine) {
      for (const keeper of keepsBy[thread.id] ?? []) {
        if (keeper !== state.me.penName) {
          readers.add(keeper);
        }
      }
    }
  }
  return {
    days: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
    includesAnonymous: true,
    keptByReaders: readers.size,
  };
}
