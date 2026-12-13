import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GardenSpecimens } from "@/features/garden/specimens";

export const metadata: Metadata = {
  title: "specimens",
  description: "dev only. one word, one plant.",
  robots: { index: false, follow: false },
};

// A design-review sheet for the word garden, never shipped: production
// answers 404 so the specimens can never be framed or indexed.
export default function GardenSpecimensPage() {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }
  return <GardenSpecimens />;
}
