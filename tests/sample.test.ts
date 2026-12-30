import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { queryRequest } from "@/shared/query";
import { adapterSuite, never } from "./adapter-suite";

const dir = mkdtempSync(path.join(tmpdir(), "query-sample-"));
process.env.USEQUERY_DATA_DIR = dir;
const { PostgresAdapter } = await import("@/server/adapters/postgres");
const { SampleExecutor } = await import("@/server/sample/executor");
const adapter = new PostgresAdapter(new SampleExecutor());

adapterSuite("sample database", async () => adapter);

it("seeds rows that satisfy every foreign key", async () => {
  const { relations, tables } = await adapter.introspect();
  const q = (id: string) => { const t = tables.find((x) => x.id === id)!; return `"${t.schema}"."${t.name}"`; };
  for (const r of relations) {
    const on = r.sourceColumns.map((c, i) => `c."${c}" = p."${r.targetColumns[i]}"`).join(" AND ");
    const sql = `SELECT count(*) FROM ${q(r.source)} c WHERE ${r.sourceColumns.map((c) => `c."${c}" IS NOT NULL`).join(" AND ")} AND NOT EXISTS (SELECT 1 FROM ${q(r.target)} p WHERE ${on})`;
    const { rows } = await adapter.execute(queryRequest.parse({ runId: crypto.randomUUID(), sql }), never);
    expect(rows, r.id).toEqual([["0"]]);
  }
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));
