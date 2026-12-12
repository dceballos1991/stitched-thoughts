import type { Metadata } from "next";
import { Feed } from "@/features/reading";

export const metadata: Metadata = {
  title: "stitched thoughts",
};

export default function Home() {
  return <Feed />;
}
