import "./globals.css";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Fraunces, Space_Grotesk } from "next/font/google";
import AppProviders from "../components/AppProviders";
import { getDocumentLang, LOCALE_COOKIE_NAME, normalizeLocale } from "../lib/i18n/localePersistence";

const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  subsets: ["latin"],
});

const fraunces = Fraunces({
  variable: "--font-fraunces",
  subsets: ["latin"],
});

const DEFAULT_SITE_URL = "https://macaquiz.com";

function resolveSiteUrl() {
  const configuredUrl = (process.env.NEXT_PUBLIC_SITE_URL ?? DEFAULT_SITE_URL).trim();

  try {
    return new URL(configuredUrl);
  } catch {
    return new URL(DEFAULT_SITE_URL);
  }
}

export const metadata: Metadata = {
  metadataBase: resolveSiteUrl(),
  title: "Macaquiz",
  description: "Realtime multiplayer quiz game",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "Macaquiz",
    description: "Realtime multiplayer quiz game",
    url: "/",
    siteName: "Macaquiz",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Macaquiz",
    description: "Realtime multiplayer quiz game",
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const initialLocale = normalizeLocale(cookieStore.get(LOCALE_COOKIE_NAME)?.value);

  return (
    <html lang={getDocumentLang(initialLocale)}>
      <body className={`${spaceGrotesk.variable} ${fraunces.variable} antialiased`}>
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-slate-900 focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
        >
          Skip to content
        </a>
        <AppProviders initialLocale={initialLocale}>{children}</AppProviders>
      </body>
    </html>
  );
}
