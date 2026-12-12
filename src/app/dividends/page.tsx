import type { Metadata } from "next";
import { DividendsView } from "@/components/dividends-view";

export const metadata: Metadata = {
  title: "配当管理",
  description:
    "保有銘柄の年間予想配当・月別カレンダー・配当金受取履歴を管理します。",
};

export default function DividendsPage() {
  return <DividendsView />;
}
