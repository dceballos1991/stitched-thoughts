import { AppHeader } from "@/features/me";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <AppHeader />
      <main className="mx-auto max-w-column px-6 pb-24 pt-10">{children}</main>
    </>
  );
}
