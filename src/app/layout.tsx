import type { Metadata } from "next";
import Link from "next/link";
import { Space_Grotesk, Plus_Jakarta_Sans, Geist_Mono } from "next/font/google";
import { FileText, History, Sparkles } from "lucide-react";
import "./globals.css";

// Distinctive display face for headings; warm geometric sans for body copy.
const spaceGrotesk = Space_Grotesk({
  variable: "--font-space-grotesk",
  subsets: ["latin"],
});

const plusJakarta = Plus_Jakarta_Sans({
  variable: "--font-plus-jakarta",
  subsets: ["latin"],
});

// Kept for tabular figures (amounts, dates) so columns align.
const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Bank Statement Parser",
  description: "Extract structured data from bank statement PDFs with Workers AI.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${spaceGrotesk.variable} ${plusJakarta.variable} ${geistMono.variable} antialiased min-h-screen`}
      >
        <SiteHeader />
        {children}
      </body>
    </html>
  );
}

function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background/70 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
        <Link href="/" className="group flex items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-xl bg-gradient-to-br from-primary to-accent-foreground text-primary-foreground shadow-lg shadow-primary/25 transition-transform group-hover:scale-105">
            <Sparkles className="size-5" />
          </span>
          <span className="font-heading text-lg font-bold tracking-tight">
            Statement<span className="text-primary">Parser</span>
          </span>
        </Link>

        <nav className="flex items-center gap-1 text-sm font-medium">
          <NavLink href="/" icon={<FileText className="size-4" />}>
            Parse
          </NavLink>
          <NavLink href="/history" icon={<History className="size-4" />}>
            History
          </NavLink>
        </nav>
      </div>
    </header>
  );
}

function NavLink({
  href,
  icon,
  children,
}: {
  href: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      {icon}
      {children}
    </Link>
  );
}
