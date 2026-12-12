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
          from wide up the centred column margin leaves room again. The
          header mirrors these paddings so its wordmark shares the
          column's text edge at every width. */}
      <main id="main" tabIndex={-1} className="mx-auto max-w-column pl-10 pr-6 pb-24 pt-10 sm:pl-12 wide:pl-6">{children}</main>
    </>
  );
}
