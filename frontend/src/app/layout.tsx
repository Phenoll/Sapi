import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import SolanaProvider from "@/components/SolanaProvider";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "SAPI · Solana Devnet USDC Invoicing",
  description:
    "Track invoices, clients, and verifiable Solana Devnet USDC settlements with SAPI.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-[#FAF9F6] text-[#1A1A1A]">
        <SolanaProvider>{children}</SolanaProvider>
      </body>
    </html>
  );
}
