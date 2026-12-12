import type { Metadata } from "next";
import { AnalyticsView } from "@/components/analytics-view";

export const metadata: Metadata = {
  title: "分析・NISA・損益レポート",
};

export default function AnalyticsPage() {
  return <AnalyticsView />;
}
