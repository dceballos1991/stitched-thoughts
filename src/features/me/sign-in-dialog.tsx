"use client";

import { useId, useState, type FormEvent, type ReactNode } from "react";
import { useClient } from "@/data/provider";
import {
  Button,
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerHandle,
  DrawerTitle,
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  Input,
  useToast,
} from "@/ui";
import { useMediaQuery } from "./use-media-query";

const PEN_NAME_PATTERN = /^[\p{L}\p{N} ._-]+$/u;

function penNameError(raw: string): string | null {
  const name = raw.trim();
  if (name.length === 0) {
    return null;
  }
  if (name.length < 3) {
    return "At least 3 characters.";
  }
  if (name.length > 20) {
    return "At most 20 characters.";
  }
  if (!PEN_NAME_PATTERN.test(name)) {
    return "Letters, numbers, space, dot, underscore, or hyphen only.";
  }
  return null;
}

/** Opens a sign-in dialog when a signed-out user tries to write. Controlled. */
export function SignInDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }): ReactNode {
  const client = useClient();
  const toast = useToast();
  const narrow = useMediaQuery("(max-width: 639px)");
  const inputId = useId();
  const errorId = `${inputId}-error`;
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const trimmed = name.trim();
  const error = penNameError(name);
  const canSubmit = !busy && trimmed.length >= 3 && trimmed.length <= 20 && PEN_NAME_PATTERN.test(trimmed);

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setName("");
      setFailed(false);
    }
    props.onOpenChange(next);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }
    setBusy(true);
    setFailed(false);
    void client
      .signIn({ penName: trimmed })
      .then(() => {
        handleOpenChange(false);
        toast(`Welcome, ${trimmed}.`);
      })
      .catch(() => {
        setFailed(true);
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const form = (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <Field invalid={error !== null || failed ? true : undefined}>
        <FieldLabel htmlFor={inputId}>Pen name</FieldLabel>
        <Input
          id={inputId}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setFailed(false);
          }}
          placeholder="moth light"
          autoComplete="off"
          aria-invalid={error !== null || undefined}
          aria-describedby={error !== null ? errorId : undefined}
        />
        {error !== null ? (
          <FieldError id={errorId} match>
            {error}
          </FieldError>
        ) : null}
        {failed ? <FieldError match>Something went wrong. Try again.</FieldError> : null}
        <FieldDescription>
          This is how named stitches are signed. You can always write anonymously.
        </FieldDescription>
      </Field>
      <div className="flex items-center justify-end gap-2">
        {narrow ? (
          <DrawerClose variant="quiet">cancel</DrawerClose>
        ) : (
          <DialogClose variant="quiet">cancel</DialogClose>
        )}
        <Button type="submit" variant="primary" disabled={!canSubmit}>
          begin
        </Button>
      </div>
    </form>
  );

  if (narrow) {
    return (
      <Drawer open={props.open} onOpenChange={handleOpenChange}>
        <DrawerBackdrop />
        <DrawerContent>
          <DrawerHandle aria-label="Resize sheet" />
          <DrawerTitle>Choose a pen name</DrawerTitle>
          {form}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={props.open} onOpenChange={handleOpenChange}>
      <DialogBackdrop />
      <DialogContent>
        <DialogTitle>Choose a pen name</DialogTitle>
        {form}
      </DialogContent>
    </Dialog>
  );
}
