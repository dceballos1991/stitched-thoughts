import { MePage } from "@/features/me/profile";

// /me is per-account and never cached (plan 14b): Cache Components
// rejects the force-dynamic export (plan 10 finding), so the
// framework's dynamic rendering plus the next.config
// Cache-Control: private, no-store header carry it instead.

export default function MeRoute() {
  return <MePage />;
}
