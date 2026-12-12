import { AppHeader } from "@/features/me";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <AppHeader />
      {/* Extra left padding below wide keeps the hanging seam, knots and
          stitch numbers on screen at phone widths and 200% zoom (a11y#6);
          from wide up the centred column margin leaves room again. */}
      <main className="mx-auto max-w-column pl-12 pr-6 pb-24 pt-10 wide:pl-6">{children}</main>
    </>
  );
}
