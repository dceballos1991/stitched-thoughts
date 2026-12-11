import type { Metadata, Viewport } from "next";
import { Geist_Mono, Shippori_Mincho } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";

const mono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
const serif = Shippori_Mincho({
  variable: "--font-shippori",
  subsets: ["latin"],
  weight: ["400", "500", "700"],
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
