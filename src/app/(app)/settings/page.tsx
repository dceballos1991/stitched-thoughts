import type { Metadata } from "next";
import { CalmSettingsPage } from "@/features/me/settings";
import { NOINDEX_ROBOTS } from "@/lib/seo/indexing";

// /settings (direction a prototype): per-account configuration, so
// noindex in every mode, exactly like /me.
export const metadata: Metadata = {
  title: "settings",
  robots: NOINDEX_ROBOTS,
};

export default function SettingsRoute() {
  return <CalmSettingsPage />;
}
