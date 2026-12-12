import type { Metadata, Viewport } from "next";
import { Geist_Mono, Shippori_Mincho } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";

/* preload stays off (perf#1): Shippori generates hundreds of unicode-range
   slices; preloading fetched every file on every cold visit. Slices now load
   on demand for the glyphs actually rendered, and only the 400 weight the
   serif text uses is generated. */
const mono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"], preload: false });
const serif = Shippori_Mincho({
  variable: "--font-shippori",
  subsets: ["latin"],
  weight: ["400"],
  preload: false,
});

export const metadata: Metadata = {
  title: "Stitched Thoughts",
  description: "A few words a day, stitched together.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f3ec" },
    { media: "(prefers-color-scheme: dark)", color: "#1c1b18" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${mono.variable} ${serif.variable}`}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
