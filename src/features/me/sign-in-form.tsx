// The /sign-in page form (client island): email + Turnstile +
// magic-link request through the StitchedClient, mirroring the
// dialog's email step. The server-component page around it keeps
// the sent-state copy; every outcome reads the same server-side.
"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useClient } from "@/data/provider";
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
    <form onSubmit={onSubmit} className="mt-6 flex flex-col gap-3">
      <label htmlFor="email" className="font-mono text-meta">
        email
      </label>
      <input
        id="email"
        type="email"
        required
        autoComplete="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        className="rounded-xs border border-rule bg-paper-raised px-3 py-2 text-ui"
      />
      <TurnstileWidget onToken={setTurnstileToken} />
      <button
        type="submit"
        className="rounded-xs border border-rule bg-paper-raised px-4 py-2 font-mono text-ui shadow-sheet"
      >
        send the link.
      </button>
    </form>
  );
}
