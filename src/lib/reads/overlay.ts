// Per-viewer thread overlay (plan 06, D-35): isMine via the
// lookup-only my_hand definer (never creates a hand, S32), keptByMe
// from a keeps primary-key lookup. The cached body is never mutated
// and carries neither field; this overlay runs uncached per request.
// Signed-out viewers make zero definer calls and get both false.
import type { Stitch, Thread } from "@/domain/types";
import { deriveStrands } from "@/domain/rules";
import type { PublicThreadBody } from "./thread-body";
import {
  fetchHandMarksById,
  isSignedIn,
  resolveExec,
  withViewerTx,
  type ReadDeps,
  type Viewer,
} from "./serialize";

/** Apply the viewer's isMine/keptByMe (and full hand-mark objects) to a cached body. */
export async function getThreadOverlay(
  viewer: Viewer,
  body: PublicThreadBody,
  deps?: ReadDeps,
): Promise<Thread> {
  const exec = resolveExec(deps);
  let myHand: string | null = null;
  let keptByMe = false;
  if (isSignedIn(viewer)) {
    await withViewerTx(deps, viewer, async (tx) => {
      const handRows = (await tx`
        select restricted.my_hand(${body.id}) as hand_id`) as unknown as {
        hand_id: string | null;
      }[];
      myHand = handRows[0]?.hand_id ?? null;
      const keepRows = (await tx`
        select 1 as kept from keeps
        where user_id = ${viewer.userId} and thread_id = ${body.id} limit 1`) as unknown as {
        kept: number;
      }[];
      keptByMe = keepRows.length > 0;
    });
  }
  const marks = await fetchHandMarksById(
    exec,
    body.stitches
      .map((stitch) => stitch.handMarkId)
      .filter((id): id is string => id !== null),
  );
  /* Strands (ST0): no parent column until plan 19 — parents degrade
     to the linear chain (previous body stitch) here too. */
  const stitches: Stitch[] = body.stitches.map((stitch, index) => ({
    id: stitch.id,
    threadId: body.id,
    parentStitchId: index === 0 ? null : (body.stitches[index - 1]?.id ?? null),
    hand: stitch.hand,
    signature: stitch.signature,
    penName: stitch.penName,
    isMine: myHand !== null && stitch.hand === myHand,
    handMark:
      stitch.handMarkId !== null
        ? (marks.get(stitch.handMarkId) ?? null)
        : null,
    text: stitch.text,
    createdAt: stitch.createdAt,
  }));
  return {
    id: body.id,
    form: body.form,
    title: body.title,
    seed: body.seed,
    tags: [...body.tags],
    lang: body.lang,
    /* Daily line (D-50): no backend support until plan 18, so threads
       serve headless and the line surfaces hide cleanly. */
    dailyLineId: null,
    dailyLineHead: null,
    createdAt: body.createdAt,
    knottedAt: body.knottedAt,
    keptByMe,
    stitches,
    strands: deriveStrands({ stitches, knottedAt: body.knottedAt }),
  };
}
