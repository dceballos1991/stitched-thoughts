import { AppHeader } from "@/features/me";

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
    </>
  );
}
