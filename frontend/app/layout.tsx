import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";
import { themeInitScript } from "@/lib/theme";
import { DEFAULT_LANGUAGE, isLanguage, LANGUAGE_COOKIE } from "@/lib/i18n";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:1994";
const description =
  "NFS-POS is a free, open-source, offline-first Point of Sale and inventory system for small retail shops in Nepal — PAN/VAT-format bills in Rs (format only, not IRD-approved) with eSewa, FonePay and QR payments. No subscription, no internet required; real billing runs locally on the shop computer.";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "NFS-POS | Offline-First POS & Inventory Management",
    template: "%s | NFS-POS",
  },
  description,
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "NFS-POS", statusBarStyle: "default" },
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/apple-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    type: "website",
    siteName: "NFS-POS",
    title: "NFS-POS | Offline-First POS & Inventory Management",
    description,
  },
  twitter: {
    card: "summary",
    title: "NFS-POS | Offline-First POS & Inventory Management",
    description,
  },
};

const structuredData = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "NFS-POS",
  applicationCategory: "BusinessApplication",
  operatingSystem: "Windows, macOS, Linux, Android, iOS",
  description,
  url: "https://github.com/nischalstha-ns/NFS-POS-With-Webcam-Bill-and-QR-Printing",
  offers: {
    "@type": "Offer",
    price: "0",
    priceCurrency: "NPR",
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const cookieLanguage = cookieStore.get(LANGUAGE_COOKIE)?.value;
  const language = isLanguage(cookieLanguage) ? cookieLanguage : DEFAULT_LANGUAGE;

  return (
    <html
      lang={language}
      data-theme="light"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
        />
        <Providers initialLanguage={language}>{children}</Providers>
      </body>
    </html>
  );
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#176c45" },
    { media: "(prefers-color-scheme: dark)", color: "#0b1410" },
  ],
};
