import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PostcardSpecimens } from "@/features/garden/postcard-specimens";

export const metadata: Metadata = {
  title: "postcard specimens",
  description: "dev only. botanical plates of three sample writings.",
  robots: { index: false, follow: false },
};

// A design-review sheet for the saved-image plates, never shipped:
// production answers 404 so the specimens can never be framed or indexed.
export default function PostcardSpecimensPage() {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }
  return <PostcardSpecimens />;
}
