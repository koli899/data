import { classify, splitStatements } from "@/shared/sql";

export type Verdict = "nothing" | "runs" | "refused" | "asks" | "warns";
/** What the app does with a script, found with the check it makes itself. */
export function verdict(sql: string, allowWrites: boolean): Verdict {
  const kinds = splitStatements(sql).map((s) => classify(s.text));
  if (!kinds.length) return "nothing";
  if (kinds.every((k) => k.readOnly)) return "runs";
  if (!allowWrites) return "refused";
  return kinds.some((k) => k.destructive) ? "warns" : "asks";
}
