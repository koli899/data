import type { Metadata } from "next";
import { SqlPage } from "@/features/sql/sql-page";

export const metadata: Metadata = { title: "SQL Playground" };

export default function Page() {
  return <SqlPage />;
}
