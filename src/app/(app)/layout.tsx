import Link from "next/link";
import { AppHeader } from "@/features/me";

const colophonLink =
  "inline-flex min-h-11 items-center font-mono text-meta text-ink-faint underline-offset-4 decoration-rule-strong transition-colors duration-calm ease-ink hover:text-ink hover:underline";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-16 focus:z-50 focus:bg-paper-raised focus:px-4 focus:py-2 focus:font-mono focus:text-ui focus:text-ink focus:shadow-float"
      >
        skip to threads
      </a>
      <AppHeader />
      {/* Extra left padding below wide keeps the hanging seam, knots and
          stitch numbers on screen at phone widths and 200% zoom (a11y#6);
          from wide up the centred column margin leaves room again. Below
          sm the insets step in (pl-8/pr-4) so the measure uses the phone;
          from sm up they are unchanged. The header mirrors these
          paddings so its wordmark shares the column's text edge. */}
      <main id="main" tabIndex={-1} className="mx-auto max-w-column pl-8 pr-4 pb-16 pt-10 [--column-skew:calc(var(--spacing)*2)] sm:pl-12 sm:[--column-skew:calc(var(--spacing)*4)] wide:pl-6 wide:[--column-skew:var(--spacing)]">{children}</main>
      {/* The colophon: one quiet line at the foot of every page, so
          the about walkthrough and the promises are always a breath
          away. Bottom padding clears the phone home indicator. */}
      <footer className="mx-auto w-full max-w-column pl-8 pr-4 pb-safe-8 sm:pl-12 wide:pl-6">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-t border-rule pt-3">
          <span className="font-serif text-ui text-ink-faint">stitched thoughts.</span>
          <nav aria-label="about and policies" className="flex flex-wrap gap-x-5">
            <Link href="/about" className={colophonLink}>
              about.
            </Link>
            <Link href="/privacy" className={colophonLink}>
              privacy.
            </Link>
            <Link href="/safety" className={colophonLink}>
              safety.
            </Link>
            <Link href="/terms" className={colophonLink}>
              terms.
            </Link>
          </nav>
        </div>
      </footer>
    </>
  );
}
