import { Suspense } from "react";
import type { Metadata } from "next";
import {
  VERIFY_PATH,
  tokenHash,
  validateCallbackURL,
} from "@/lib/auth/magic-link-continue";
import { NOINDEX_ROBOTS } from "@/lib/seo/indexing";
import { FormShell } from "@/features/reading/shells";

// Magic-link continue page (D-20): loading it consumes nothing —
// the token is verified only when the reader presses Continue
// (mail scanners prefetch GETs; a forwarded link must decay fast).
// The token is stripped from the address bar on load. No
// analytics or error-reporting client script ships on this route.
// The Referrer-Policy response header is plan 14b's next.config
// entry; this page deliberately sets no headers.

export const metadata: Metadata = {
  title: "continue",
  referrer: "no-referrer",
  robots: NOINDEX_ROBOTS,
};

type ContinuePageProps = {
  searchParams: Promise<{
    token?: string | string[];
    callbackURL?: string | string[];
    error?: string | string[];
  }>;
};

function first(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

export default function ContinuePage(props: ContinuePageProps) {
  return (
    <Suspense fallback={<section className="mx-auto max-w-md"><FormShell /></section>}>
      <ContinueContent {...props} />
    </Suspense>
  );
}

async function ContinueContent({
  searchParams,
}: ContinuePageProps) {
  const params = await searchParams;
  const token = first(params.token);
  const callbackURL = validateCallbackURL(first(params.callbackURL)) ?? "/";
  const hasError = first(params.error) !== "";

  return (
    <section className="mx-auto max-w-md">
      <h1 className="font-serif text-piece">continue to stitched thoughts.</h1>
      {hasError ? (
        <p className="mt-4 text-ui">
          this link has expired or has already been used. sign in again to
          get a fresh one — links last five minutes.
        </p>
      ) : (
        <p className="mt-4 text-ui">
          your link is ready. continuing signs you in on this device.
        </p>
      )}
      {token ? (
        <form method="get" action={VERIFY_PATH} className="mt-6">
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="callbackURL" value={callbackURL} />
          <input type="hidden" name="errorCallbackURL" value="/sign-in/continue" />
          <button
            type="submit"
            data-token-hash={tokenHash(token)}
            className="rounded-xs border border-rule bg-paper-raised px-4 py-2 font-mono text-ui shadow-sheet"
          >
            continue.
          </button>
        </form>
      ) : (
        <p className="mt-4 text-ui">this link is incomplete.</p>
      )}
      <script>
        {`history.replaceState(null, "", location.pathname);`}
      </script>
    </section>
  );
}
