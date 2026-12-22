import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { AppShell } from "@/components/app-shell";
import { DriveSyncProvider } from "@/lib/drive-sync-context";
import { PortfolioProvider } from "@/lib/portfolio-context";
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
  title: {
    default: "Kabu Log Folio | 保有銘柄・配当・売買チャート管理",
    template: "%s | Kabu Log Folio",
  },
  description:
    "日本株・米国株・投資信託の保有銘柄一覧、配当管理、価格推移・売買タイミングチャート、SBI証券CSVインポートを管理する個人用Webアプリケーション",
  applicationName: "Kabu Log Folio",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "KabuLog",
  },
  icons: {
    icon: [
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon.svg", type: "image/svg+xml" },
    ],
    apple: [
      {
        url: "/icons/apple-touch-icon.png",
        sizes: "180x180",
        type: "image/png",
      },
    ],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0f172a" },
  ],
};

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem("kabu-log-folio:theme");var d=t==="dark"||(t!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);if(d){document.documentElement.classList.add("dark");}var c=localStorage.getItem("kabu-log-folio:color-mode");if(c==="jp"||c==="cvd"){document.documentElement.setAttribute("data-color-mode",c);}}catch(e){}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="ja"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full bg-canvas text-ink">
        <PortfolioProvider>
          <DriveSyncProvider>
            <AppShell>{children}</AppShell>
          </DriveSyncProvider>
        </PortfolioProvider>
      </body>
    </html>
  );
}
