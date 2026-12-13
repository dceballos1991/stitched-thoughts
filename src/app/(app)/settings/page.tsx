import type { Metadata } from "next";
import { SettingsPage } from "@/features/me/settings-page";
import { NOINDEX_ROBOTS } from "@/lib/seo/indexing";

// /settings holds per-account configuration, so noindex in every
// mode, exactly like /me.
export const metadata: Metadata = {
  title: "settings",
  robots: NOINDEX_ROBOTS,
};

export default function SettingsRoute() {
  return <SettingsPage />;
}
