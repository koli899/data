import type { Metadata } from "next";
import { DesignerPage } from "@/features/designer/designer-page";

export const metadata: Metadata = { title: "Schema Designer" };

export default function Page() {
  return <DesignerPage />;
}
