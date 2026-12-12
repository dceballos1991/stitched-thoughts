// The /sign-in page form (client island): email + Turnstile +
// magic-link request through the StitchedClient, mirroring the
// dialog's email step. The server-component page around it keeps
// the sent-state copy; every outcome reads the same server-side.
// UXME-14: built from the kit Field/Input/Button like the dialog,
// never hand-rolled input and button classes.
"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useClient } from "@/data/provider";
import { Button, Field, FieldLabel, Input } from "@/ui";
import { TurnstileWidget } from "./sign-in-dialog";

export function SignInForm() {
  const client = useClient();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await client.requestMagicLink({ email: email.trim(), turnstileToken });
    } catch {
      // Identical outcome either way; the send sequence decides
      // suppression server-side.
    }
    router.push("/sign-in?sent=1");
  }

  return (
    <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-4">
      <Field>
        <FieldLabel htmlFor="email">email</FieldLabel>
        <Input
          id="email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </Field>
      <TurnstileWidget onToken={setTurnstileToken} />
      <div className="flex justify-end">
        <Button type="submit" variant="primary" className="min-h-11">
          send the link.
        </Button>
      </div>
    </form>
  );
}
