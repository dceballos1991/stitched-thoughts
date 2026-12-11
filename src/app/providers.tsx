"use client";
// The ONLY file outside src/sim that imports it. Swap createSimClient for the real client later.
import type { ReactNode } from "react";
import { StitchedProvider } from "@/data/provider";

export function Providers({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
