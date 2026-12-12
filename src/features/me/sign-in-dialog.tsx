"use client";

import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { useClient, useStitched } from "@/data/provider";
import { errorCode, type StitchedErrorCode } from "@/data/errors";
import { countGraphemes, normalizePenName, validatePenName } from "@/domain/rules";
import {
  Button,
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  Input,
  ResponsiveDialog,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogTitle,
  useSoundOptional,
  useToast,
} from "@/ui";

function validationCopy(raw: string, takenNames?: Iterable<string>): string | null {
  const name = normalizePenName(raw);
  if (name === "") {
    return null;
  }
  const problem = validatePenName(name, takenNames);
  if (problem === null) {
    return null;
  }
  if (problem === "length") {
    return countGraphemes(name) < 3 ? "at least 3 characters." : "at most 20 characters.";
  }
  if (problem === "reserved") {
    return "that name is reserved. try another.";
  }
  if (problem === "profanity") {
    return "that name is not allowed. try another.";
  }
  if (problem === "taken") {
    return "that pen name is taken. try another.";
  }
  return "letters, numbers, space, dot, underscore, or hyphen only.";
}

function serverCopy(code: StitchedErrorCode, raw: string, takenNames?: Iterable<string>): string {
  if (code === "invalid-pen-name") {
    return validationCopy(raw, takenNames) ?? "that pen name does not work. try another.";
  }
  if (code === "not-allowed") {
    return "you are already signed in.";
  }
  if (code === "rate-limited") {
    return "too many tries. wait a moment and try again.";
  }
  if (code === "offline") {
    return "you appear to be offline.";
  }
  return "something went wrong. try again.";
}

/** Opens a sign-in dialog when a signed-out user tries to write. Controlled. */
export function SignInDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }): ReactNode {
  const client = useClient();
  const toast = useToast();
  const sound = useSoundOptional();
  const inputId = useId();
  const errorId = `${inputId}-error`;
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [failed, setFailed] = useState<StitchedErrorCode | null>(null);
  const threads = useStitched((state) => state.threads);
  const following = useStitched((state) => state.me?.following);
  // Pen names already in use, by skeleton in the validator: every named hand
  // in the threads, plus names I follow. The client backstops names this
  // snapshot cannot see (its saved-identity registry) and says so in words.
  const takenNames = useMemo(() => {
    const taken = new Set<string>();
    for (const thread of threads) {
      for (const stitch of thread.stitches) {
        if (stitch.signature === "named" && stitch.penName !== null) {
          taken.add(stitch.penName);
        }
      }
    }
    for (const penName of following ?? []) {
      taken.add(penName);
    }
    return taken;
  }, [threads, following]);

  const trimmed = normalizePenName(name);
  const validation = validationCopy(name, takenNames);
  const canSubmit = !busy && validatePenName(trimmed, takenNames) === null;
  const shownError =
    (touched || attempted) && validation !== null
      ? validation
      : failed !== null
        ? serverCopy(failed, name, takenNames)
        : null;

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setName("");
      setTouched(false);
      setAttempted(false);
      setFailed(null);
    }
    props.onOpenChange(next);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit) {
      setAttempted(true);
      return;
    }
    setBusy(true);
    setFailed(null);
    void client
      .signIn({ penName: trimmed })
      .then(() => {
        sound?.play("signin");
        handleOpenChange(false);
        toast(`welcome, ${trimmed}.`);
      })
      .catch((error: unknown) => {
        /* The field error explains the failure on screen, so no error sound. */
        setFailed(errorCode(error));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const form = (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <Field invalid={shownError !== null ? true : undefined}>
        <FieldLabel htmlFor={inputId}>pen name</FieldLabel>
        <Input
          id={inputId}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setFailed(null);
          }}
          onBlur={() => setTouched(true)}
          placeholder="moth light"
          autoComplete="off"
          aria-invalid={shownError !== null || undefined}
          aria-describedby={shownError !== null ? errorId : undefined}
        />
        {shownError !== null ? (
          <FieldError id={errorId} match>
            {shownError}
          </FieldError>
        ) : null}
        <FieldDescription>
          this is how named stitches are signed. you can always write anonymously.
        </FieldDescription>
      </Field>
      <div className="flex items-center justify-end gap-2">
        <ResponsiveDialogClose variant="quiet">cancel</ResponsiveDialogClose>
        <Button type="submit" variant="primary" disabled={!canSubmit}>
          sign in
        </Button>
      </div>
    </form>
  );

  return (
    <ResponsiveDialog open={props.open} onOpenChange={handleOpenChange}>
      <ResponsiveDialogContent>
        <ResponsiveDialogTitle>choose a pen name</ResponsiveDialogTitle>
        {form}
      </ResponsiveDialogContent>
    </ResponsiveDialog>
  );
}
