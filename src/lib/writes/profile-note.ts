// The owner's profile note write (wave 8): set or clear the short
// text resting under the pen name for visitors. Normalisation and
// caps are the domain rules (`normalizeProfileNote`,
// `profileNoteProblem`); an over-cap draft rejects `too-long`
// before anything is read or written. A kept note first passes the
// same tier-1 moderation seam stitches ride (`WriteDeps.moderate`,
// defaulting to `defaultModerateAtWrite`): off unless a model is
// configured, fail-open on unavailable, and a reject or quarantine
// refuses the save as `not-a-stitch` — a profile note has no hidden
// state to rest in, so nothing is stored instead.
import { StitchedError } from "@/data/errors";
import { normalizeProfileNote, profileNoteProblem } from "@/domain/rules";
import { truncateToMinute } from "@/lib/time";
import { deterministicScreens } from "@/lib/moderation/deterministic";
import type { Tier1Input } from "@/lib/moderation/moderate";
import {
  defaultModerateAtWrite,
  emitPostCommit,
  runWriteTx,
  type WriteDeps,
  type WriteModerationResult,
} from "./stitch";
import { asStitchedError } from "./errors-map";
import {
  invalidateWriter as defaultInvalidateWriter,
} from "@/lib/reads/invalidate";

const REFUSING = new Set(["reject", "quarantine", "cached-reject"]);

async function moderateNote(
  deps: WriteDeps,
  note: string,
): Promise<WriteModerationResult> {
  const input: Tier1Input = {
    candidateText: note,
    previousText: null,
    sameHandAsPrevious: false,
    form: "fragment",
  };
  const screens = deterministicScreens({ candidateText: note, form: "fragment" });
  const fn =
    deps.moderate ??
    ((tier1, tier1Screens) =>
      defaultModerateAtWrite(tier1, tier1Screens, {
        mode: deps.moderationMode,
        timeoutMs: deps.moderateTimeoutMs,
        promptVersion: deps.moderationPromptVersion,
      }));
  try {
    return await fn(input, screens);
  } catch {
    return {
      disposition: "unavailable",
      verdict: null,
      reason: null,
      confidence: null,
      model: "unconfigured",
      promptVersion: deps.moderationPromptVersion ?? "",
      usage: null,
    };
  }
}

export async function setProfileNoteCore(
  note: string | null,
  deps: WriteDeps,
): Promise<void> {
  const route = "set-profile-note";
  try {
    const normalized = normalizeProfileNote(note);
    if (profileNoteProblem(normalized) !== null) {
      throw new StitchedError("too-long");
    }
    if (normalized !== null) {
      const outcome = await moderateNote(deps, normalized);
      if (REFUSING.has(outcome.disposition)) {
        throw new StitchedError("not-a-stitch");
      }
    }
    const stamp = truncateToMinute(new Date()).toISOString();
    const penName = await runWriteTx(deps, async (tx) => {
      const rows = (await tx`
        update writer_profiles
        set profile_note = ${normalized}, updated_at = ${stamp}::timestamptz
        where user_id = ${deps.writer.userId}
        returning pen_name`) as unknown as { pen_name: string | null }[];
      return rows[0]?.pen_name ?? null;
    });
    const invalidateW = deps.invalidateWriter ?? defaultInvalidateWriter;
    if (penName !== null) {
      await emitPostCommit(route, () => {
        invalidateW(penName);
      });
    }
  } catch (error) {
    throw asStitchedError(error, route);
  }
}
