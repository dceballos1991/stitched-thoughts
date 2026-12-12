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

  14a swap (one import + one function body, see build-notes plan 15):
  useSignInGate below is a local carrier because 14a's
  @/data/provider value has not landed yet. When it does, delete
  SignInGateContext/SignInGateProvider/the local hook, import
  { useSignInGate } from "@/data/provider", and replace
  transferHeldDraft's body with draftStore.transferSignedOutDraft.
  The type is 04's SignInGateContextValue, imported, never redefined.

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
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import type { SignInGateContextValue, StitchedClient } from "@/data/client";
import { useClient } from "@/data/provider";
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
  Local carrier for the E24 seam until 14a lands the provider value
  (see header). The default resolves "abandoned": with no opener
  registered the gate closes silently and the draft rests.
*/
const abandonedGate: SignInGateContextValue = {
  requestSignIn: () => Promise.resolve("abandoned"),
  registerSignInOpener: () => {},
};

export const SignInGateContext = createContext<SignInGateContextValue>(abandonedGate);

export function SignInGateProvider({
  value,
  children,
}: {
  value: SignInGateContextValue;
  children: ReactNode;
}) {
  return <SignInGateContext.Provider value={value}>{children}</SignInGateContext.Provider>;
}

export function useSignInGate(): SignInGateContextValue {
  return useContext(SignInGateContext);
}

/*
  14a swap point: move the signed-out resting draft into the claimed
  account's partition. Pre-14a (sim/fake clients partition drafts by
  current identity) re-saving under the claimed identity lands the
  same resting draft there. 14a replaces this body with
  draftStore.transferSignedOutDraft(draftKeyForDraft(held.draft),
  accountHashOf(new me.id)) so no signed-out copy remains.
*/
async function transferHeldDraft(client: StitchedClient, held: HeldPublish): Promise<void> {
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
        const outcome = await requestSignIn().catch((): "abandoned" => "abandoned");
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
