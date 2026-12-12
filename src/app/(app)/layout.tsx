import { AppHeader } from "@/features/me";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:bg-paper-raised focus:px-4 focus:py-2 focus:font-mono focus:text-ui focus:text-ink focus:shadow-float"
      >
        skip to threads
      </a>
      <AppHeader />
      <main id="main" tabIndex={-1} className="mx-auto max-w-column px-6 pb-24 pt-10">
        {children}
      </main>
    </>
  );
}
