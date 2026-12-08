import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import localFont from "next/font/local";
import SessionProviderWrapper from "@/components/SessionProviderWrapper";
import NavBar from "@/components/NavBar";
import ReportBugButton from "@/components/ReportBugButton";
import "./globals.css";

// Noto Sans (Latin and digits) first, then Noto Sans Thai for everything
// Noto Sans has no glyph for: the Round-07 pairing. Two families rather than
// one, because faces sharing a weight would otherwise shadow each other.
// Self-hosted from app/fonts (OFL, see LICENSE-Noto.txt).
const notoLatin = localFont({
  src: [
    { path: "./fonts/NotoSans-Regular.ttf", weight: "400", style: "normal" },
    { path: "./fonts/NotoSans-Bold.ttf", weight: "700", style: "normal" },
  ],
  variable: "--font-noto-latin",
  display: "swap",
});
const notoThai = localFont({
  src: [
    { path: "./fonts/NotoSansThai-Regular.ttf", weight: "400", style: "normal" },
    { path: "./fonts/NotoSansThai-Bold.ttf", weight: "700", style: "normal" },
  ],
  variable: "--font-noto-thai",
  display: "swap",
});

const APP_NAME = "TDFB Expense Tracking";
const APP_DESCRIPTION = "ระบบบันทึกและติดตามค่าใช้จ่าย TDFB";

export const metadata: Metadata = {
  title: APP_NAME,
  description: APP_DESCRIPTION,
  // Lets iOS run the app full-screen once added to the home screen; Android
  // takes this from the manifest's display/theme_color instead.
  appleWebApp: { capable: true, title: "TDFB Expense", statusBarStyle: "black-translucent" },
  // Composited once as a static PNG (public/og-image.png) rather than
  // generated per-request: the card is the same for every page, so a static
  // file is simpler than an edge function and needs no font-fetching at
  // request time. Regenerate with `python3 scripts/generate-og-image.py`.
  openGraph: {
    title: APP_NAME,
    description: APP_DESCRIPTION,
    images: [{ url: "/og-image.png", width: 1200, height: 630, alt: APP_NAME }],
    locale: "th_TH",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: APP_NAME,
    description: APP_DESCRIPTION,
    images: ["/og-image.png"],
  },
};

export const viewport: Viewport = {
  themeColor: "#FCFDFE", // matches the A+B header surface
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="th" className="h-full">
      <body className={`${notoLatin.variable} ${notoThai.variable} min-h-full flex flex-col bg-[var(--page)] text-[var(--ink)]`}>
        <SessionProviderWrapper>
          <NavBar />
          {/* Bottom padding clears the mobile tab bar (64px + iOS safe area). */}
          <main className="flex-1 pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-0">{children}</main>
          <ReportBugButton />
        </SessionProviderWrapper>
      </body>
    </html>
  );
}
