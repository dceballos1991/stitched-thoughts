import { Suspense } from "react";
import type { Metadata } from "next";
import { SignInForm } from "@/features/me/sign-in-form";
import { FormShell } from "@/features/reading/shells";
import { NOINDEX_ROBOTS } from "@/lib/seo/indexing";

// Sign-in landing (the form is a client island so the Turnstile
// widget can supply its token; the dialog UI is plan 14b).
// Submitting requests a 5-minute magic link. Every outcome reads
// the same — check your email — so the page never confirms whether
// an address has an account.

export const metadata: Metadata = {
  title: "sign in",
  robots: NOINDEX_ROBOTS,
};

type SignInPageProps = {
  searchParams: Promise<{ sent?: string | string[] }>;
};

export default function SignInPage(props: SignInPageProps) {
  return (
    <Suspense fallback={<section className="mx-auto max-w-md"><FormShell /></section>}>
      <SignInContent {...props} />
    </Suspense>
  );
}

async function SignInContent({ searchParams }: SignInPageProps) {
  const params = await searchParams;
  const sent = Array.isArray(params.sent)
    ? params.sent[0] === "1"
    : params.sent === "1";

  return (
    <section className="mx-auto max-w-md">
      <h1 className="font-serif text-title">sign in.</h1>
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
          <SignInForm />
          <p className="mt-4 font-mono text-meta text-ink-faint">
            the header sign-in does the same thing, in place.
          </p>
        </>
      )}
    </section>
  );
}
