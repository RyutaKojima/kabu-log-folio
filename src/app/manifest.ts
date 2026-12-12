import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Kabu Log Folio | 株式ポートフォリオ管理",
    short_name: "KabuLog",
    description:
      "日本株・米国株・投資信託の保有銘柄、配当管理、価格推移・売買チャート、SBI証券CSVインポートを管理する個人用ポートフォリオアプリ",
    start_url: "/",
    display: "standalone",
    background_color: "#f6f7f9",
    theme_color: "#16324f",
    lang: "ja",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/icons/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
