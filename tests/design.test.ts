import { PGlite } from "@electric-sql/pglite";
import { afterAll, describe, expect, it } from "vitest";
import { addReference, checkDraft, connect, draftSql, importTable, newColumn, newTable, type Draft } from "@/shared/design";
import type { ColumnMeta, DatabaseSnapshot, TableMeta } from "@/shared/metadata";

const col = (name: string, type: string): ColumnMeta => ({ name, position: 1, type, family: "number", nullable: false, default: null, generated: null, identity: false, enumValues: null, comment: null });
const users: TableMeta = { id: "public.users", schema: "public", name: "users", kind: "table", comment: null, rowEstimate: 1, sizeBytes: 1, indexBytes: 1, partitions: 0, columns: [col("id", "uuid"), col("email", "text")], primaryKey: ["id"], indexes: [], constraints: [], junction: false };
const snapshot: DatabaseSnapshot = { engine: "postgres", version: "16", database: "d", user: "u", sizeBytes: 1, isReplica: false, capturedAt: "", siblings: [], dependencies: [], relations: [], schemas: [{ name: "public", comment: null }], tables: [users] };
const db = new PGlite();
afterAll(() => db.close());
const at = { x: 0, y: 0 };

describe("schema designer", () => {
  it("writes SQL that Postgres accepts, including cycles, odd names and existing tables", async () => {
    let draft: Draft = { tables: [importTable(users, at)], relations: [] };
    const team = { ...newTable(draft, "app", at), name: "teams" };
    const member = { ...newTable(draft, "app", at), name: "Team Members" };
    member.columns.push(newColumn({ name: "order", type: "integer", nullable: false, default: "0" }), newColumn({ name: "badge", unique: true }));
    draft.tables.push(team, member);
    draft = addReference(draft, member.id, team.id);
    draft = addReference(draft, member.id, users.id);
    draft = addReference(draft, team.id, member.id);
    draft = addReference(draft, users.id, team.id);
    draft = addReference(draft, team.id, team.id);
    draft.relations[0].onDelete = "CASCADE";
    expect(checkDraft(draft, snapshot)).toEqual([]);
    const sql = draftSql(draft, snapshot);
    expect(sql).not.toContain("CREATE TABLE public.users");
    await db.exec("CREATE TABLE public.users (id uuid PRIMARY KEY, email text NOT NULL)");
    await db.exec(sql);
    const { rows } = await db.query<{ n: string }>("select count(*) n from pg_constraint where contype = 'f'");
    expect(Number(rows[0].n)).toBe(5);
    const names = draft.tables.find((t) => t.name === "Team Members")!.columns.map((c) => c.name);
    expect(names).toContain("team_id");
    expect(names).toContain("user_id");
    expect(draft.tables[0].columns.at(-1)).toMatchObject({ name: "team_id", type: "bigint", nullable: true });
  });

  it("turns a line drawn from the key around and matches the type", () => {
    const a = newTable({ tables: [], relations: [] }, "public", at);
    const b = { ...newTable({ tables: [a], relations: [] }, "public", at) };
    const ref = newColumn({ name: "a_ref", type: "text" });
    b.columns.push(ref);
    const next = connect({ tables: [a, b], relations: [] }, { table: a.id, column: a.columns[0].id }, { table: b.id, column: ref.id });
    expect(next.relations[0]).toMatchObject({ source: b.id, target: a.id });
    expect(next.tables[1].columns.at(-1)?.type).toBe("bigint");
  });

  it("explains what's wrong before any SQL is written", () => {
    const t = newTable({ tables: [], relations: [] }, "public", at);
    t.name = "users";
    t.columns = [newColumn({ name: "x", type: "text; drop table users" }), newColumn({ name: "x" }), newColumn()];
    const text = checkDraft({ tables: [t], relations: [] }, snapshot).map((p) => p.text).join("\n");
    for (const part of ["already exists", "no primary key", "two columns named x", "needs a valid type", "without a name"]) expect(text).toContain(part);
  });
});
