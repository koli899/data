import type { Metadata } from "next";
import { HistoryPage } from "@/features/history/history-page";

export const metadata: Metadata = { title: "Query History" };

export default function Page() {
  return <HistoryPage />;
}
