"use client";

/*
  WriteFirstGate (Gate H, D-17): a signed-out visitor writes a full
  stitch before any pen-name ask. Publishing while signed out (or
  signed in but unclaimed) saves the trial draft on-device, shows
  only the interrupt copy, and awaits the sign-in gate; claiming
  transfers the resting draft to the new account and publishes the
  held attempt exactly once. Abandoning auth closes silently and
  the draft rests in the signed-out partition. Reading, composing
  and reading back never prompt. Trial-publish Turnstile is verified
  at claim time only (D-23/E26); this gate never re-verifies it.

  Seam (E24, exact): the gate calls useSignInGate().requestSignIn()
  and awaits "claimed" | "abandoned". No prop callback triggers
  sign-in, and this component owns no dialog UI.

  Plan 14a landed the seam: useSignInGate comes from
  @/data/provider, and transferHeldDraft moves the resting draft
  with draftStore.transferSignedOutDraft (the only cross-partition
  move), then re-saves through the client so sim/fake snapshots
  stay in step.

  Mounting (14b, both composers; exact props):
    const [clientMutationId] = useState(() => crypto.randomUUID());
    // mint once per attempt sequence and reuse on retry/resume —
    // never mint a fresh id at resume, or 05 double-debits.
    const held: HeldPublish = { draft: currentDraft, clientMutationId };
    <WriteFirstGate
      held={held}
      onPublishReady={async (held) => {
        // publish FROM held (its draft + clientMutationId), then
        // discard the resting draft; never from captured state.
      }}
    >
      <Button type="button" variant="primary">add stitch</Button>
    </WriteFirstGate>
  The wrapped button carries no publish onClick of its own: the
  gate drives the click (claimed included) and calls
  onPublishReady(held) once per accepted attempt.
*/
import { useCallback, useRef, useState, type ReactNode } from "react";
import type { StitchedClient } from "@/data/client";
import { accountHashFor, draftStore } from "@/data/draft-store";
import { useClient, useSignInGate } from "@/data/provider";
import type { Draft, DraftKey } from "@/domain/types";

/** One held publish attempt: the resting draft plus the mutation id
 *  minted for this attempt sequence (reused verbatim on resume). */
export type HeldPublish = {
  draft: Draft;
  clientMutationId: string;
};

export const WRITE_FIRST_INTERRUPT_COPY = "name it when you publish.";

export function draftKeyForDraft(draft: Draft): DraftKey {
  return draft.kind === "stitch" ? { kind: "stitch", threadId: draft.threadId } : { kind: "new-thread" };
}

/*
  Move the signed-out resting draft into the claimed account's
  partition. The IndexedDB transfer is the only cross-partition
  move (plan 14a); the client re-save keeps sim/fake snapshots and
  the HTTP client's in-memory draft list in step. Either path
  failing leaves the composer holding the words.
*/
async function transferHeldDraft(client: StitchedClient, held: HeldPublish): Promise<void> {
  const me = client.getSnapshot().me;
  try {
    if (me !== null) {
      const hash = await accountHashFor(me.id);
      await draftStore.transferSignedOutDraft(draftKeyForDraft(held.draft), hash);
    }
  } catch {
    /* fall through to the client save below */
  }
  try {
    await client.saveDraft?.(held.draft);
  } catch {
    /* the signed-out copy still rests and the composer holds the words */
  }
}

export function useTrialPublish(onPublishReady: (held: HeldPublish) => void | Promise<void>) {
  const client = useClient();
  const { requestSignIn } = useSignInGate();
  const [isHeld, setIsHeld] = useState(false);
  const inFlightRef = useRef(false);

  const attemptPublish = useCallback(
    async (held: HeldPublish): Promise<"published" | "abandoned"> => {
      if (inFlightRef.current) {
        return "abandoned";
      }
      inFlightRef.current = true;
      try {
        const current = client.getSnapshot().me;
        if (current !== null && current.claimed) {
          await onPublishReady(held);
          return "published";
        }
        try {
          await client.saveDraft?.(held.draft);
        } catch {
          /* the composer still holds the words; the interrupt goes on */
        }
        setIsHeld(true);
        /* A daily-line opening names its consequence before the tap
           resolves (ux apply U7): the held draft carries the line id. */
        const note =
          held.draft.kind === "new-thread" && held.draft.dailyLineId
            ? "sign in to continue today's line."
            : undefined;
        const outcome = await requestSignIn(note).catch((): "abandoned" => "abandoned");
        if (outcome !== "claimed") {
          return "abandoned";
        }
        await transferHeldDraft(client, held);
        await onPublishReady(held);
        return "published";
      } finally {
        inFlightRef.current = false;
        setIsHeld(false);
      }
    },
    [client, onPublishReady, requestSignIn],
  );

  return { attemptPublish, isHeld };
}

export function WriteFirstGate({
  held,
  onPublishReady,
  children,
}: {
  held: HeldPublish;
  onPublishReady: (held: HeldPublish) => void | Promise<void>;
  children: ReactNode;
}) {
  const { attemptPublish, isHeld } = useTrialPublish(onPublishReady);
  return (
    <>
      <span
        onClickCapture={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void attemptPublish(held);
        }}
      >
        {children}
      </span>
      {isHeld ? (
        <p className="font-mono text-meta text-ink-soft">{WRITE_FIRST_INTERRUPT_COPY}</p>
      ) : null}
    </>
  );
}
