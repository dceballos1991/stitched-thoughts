import type { Metadata } from "next";
import { Garden } from "@/features/garden";

export const metadata: Metadata = {
  title: "word garden",
  description: "a quiet page to write in. nothing is posted, and the words stay in this browser.",
  alternates: { canonical: "/garden" },
};

export default function GardenPage() {
  return <Garden />;
}
