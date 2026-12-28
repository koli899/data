import type { Metadata } from "next";
import { ChartsPage } from "@/features/charts/charts-page";

export const metadata: Metadata = { title: "Data Visualization" };

export default function Page() {
  return <ChartsPage />;
}
