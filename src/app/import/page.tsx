import type { Metadata } from "next";
import { ImportView } from "@/components/import-view";

export const metadata: Metadata = {
  title: "CSVインポート",
};

export default function ImportPage() {
  return <ImportView />;
}
