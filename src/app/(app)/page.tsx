import type { Metadata } from "next";
import { Feed } from "@/features/reading";
import { HomeJsonLd } from "@/features/seo/json-ld";

export const metadata: Metadata = {
  title: "stitched thoughts",
};

export default function Home() {
  return (
    <>
      <HomeJsonLd />
      <Feed />
    </>
  );
}
