"use client";
import { Table2 } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/feedback";

/** For a pasted structure, on pages that are about rows. */
export const NoRows = () => (
  <EmptyState className="h-full" icon={<Table2 />} title="Only the structure is here" action={<Button asChild><Link href="/connections?new=1&how=computer">Connect to the live database</Link></Button>}>
    You pasted this database&apos;s tables and relationships, which don&apos;t include any rows.
  </EmptyState>
);
