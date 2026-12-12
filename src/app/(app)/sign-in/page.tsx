import { Suspense } from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth/core";

// Sign-in landing (server page only; the dialog UI is plan 14b).
// Submitting requests a 5-minute magic link. Every outcome reads
// the same — check your email — so the page never confirms whether
// an address has an account.

export const metadata: Metadata = {
  title: "sign in · stitched thoughts",
};

type SignInPageProps = {
  searchParams: Promise<{ sent?: string | string[] }>;
};

export default function SignInPage(props: SignInPageProps) {
  return (
    <Suspense fallback={null}>
      <SignInContent {...props} />
    </Suspense>
  );
}

async function SignInContent({ searchParams }: SignInPageProps) {
  const params = await searchParams;
  const sent = Array.isArray(params.sent)
    ? params.sent[0] === "1"
    : params.sent === "1";

  async function requestLink(formData: FormData) {
    "use server";
    const email = String(formData.get("email") ?? "");
    try {
      await getAuth().api.signInMagicLink({
        body: { email, callbackURL: "/" },
        headers: await headers(),
      });
    } catch {
      // Identical outcome either way; the send sequence decides
      // suppression server-side.
    }
    redirect("/sign-in?sent=1");
  }

  return (
    <section className="mx-auto max-w-md">
      <h1 className="font-serif text-piece">sign in.</h1>
      {sent ? (
        <p className="mt-4 text-ui">
          check your email for a link. it lasts five minutes.
        </p>
      ) : (
        <>
          <p className="mt-4 text-ui">
            enter your email and we will send a sign-in link. no password,
            ever.
          </p>
          <form action={requestLink} className="mt-6 flex flex-col gap-3">
            <label htmlFor="email" className="font-mono text-meta">
              email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              required
              autoComplete="email"
              className="rounded-xs border border-rule bg-paper-raised px-3 py-2 text-ui"
            />
            <button
              type="submit"
              className="rounded-xs border border-rule bg-paper-raised px-4 py-2 font-mono text-ui shadow-sheet"
            >
              send the link.
            </button>
          </form>
        </>
      )}
    </section>
  );
}
