import type { Metadata } from "next";
import { HoldingsView } from "@/components/holdings-view";

export const metadata: Metadata = {
  title: "保有銘柄一覧",
};

export default function HomePage() {
  return <HoldingsView />;
}
