import type { Metadata } from "next";
import { DiagramPage } from "@/features/diagram/diagram-page";

export const metadata: Metadata = { title: "Relationships" };

export default function Page() {
  return <DiagramPage />;
}
