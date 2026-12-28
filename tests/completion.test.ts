import { describe, expect, it } from "vitest";
import { complete, tablesInScope } from "@/features/sql/completion";
import type { ColumnMeta, DatabaseSnapshot, TableMeta } from "@/shared/metadata";
import { redactSecrets } from "@/shared/sql";

const col = (name: string): ColumnMeta => ({ name, position: 1, type: "integer", family: "number", nullable: false, default: null, generated: null, identity: false, enumValues: null, comment: null });
const table = (schema: string, name: string, columns: string[]): TableMeta => ({ id: `${schema}.${name}`, schema, name, kind: "table", comment: null, rowEstimate: 1, sizeBytes: 1, indexBytes: 1, partitions: 0, columns: columns.map(col), primaryKey: ["id"], indexes: [], constraints: [], junction: false });
const snapshot: DatabaseSnapshot = {
  engine: "postgres", version: "16", database: "d", user: "u", sizeBytes: 1, isReplica: false, capturedAt: "", siblings: [], dependencies: [],
  schemas: [{ name: "public", comment: null }, { name: "sales", comment: null }],
  tables: [table("public", "users", ["id", "email"]), table("sales", "orders", ["id", "user_id", "Total Paid"]), table("sales", "carriers", ["id"])],
  relations: [{ id: "r", name: "r", source: "sales.orders", sourceColumns: ["user_id"], target: "public.users", targetColumns: ["id"], cardinality: "one-to-many", optional: false, onUpdate: "NO ACTION", onDelete: "NO ACTION", indexed: true }],
};
/** The bar marks the cursor. */
const at = (text: string) => complete(snapshot, text.replace("|", ""), text.indexOf("|"));
const labels = (text: string) => at(text).map((s) => s.label);

describe("SQL completion", () => {
  it("reads aliases, quoted names and comma lists", () => {
    const scope = tablesInScope(snapshot, 'select * from sales.orders as o, users u join "sales"."carriers" on true where 1=1');
    expect(scope.map((s) => [s.alias, s.table.id])).toEqual([["o", "sales.orders"], ["u", "public.users"], ["carriers", "sales.carriers"]]);
  });
  it("sees every table when none has an alias", () => {
    expect(tablesInScope(snapshot, "select * from sales.orders join users on true left join sales.carriers on true").map((s) => s.alias)).toEqual(["orders", "users", "carriers"]);
    expect(at("select * from sales.orders join users on |")[0].insert).toBe("orders.user_id = users.id");
  });
  it("offers columns after an alias, quoting where needed", () => {
    const items = at("select o.| from sales.orders o");
    expect(items.map((i) => i.insert)).toEqual(["id", "user_id", '"Total Paid"']);
  });
  it("offers a schema's tables after its name", () => expect(labels("select * from sales.|")).toEqual(["orders", "carriers"]));
  it("offers tables after FROM and puts related ones first after JOIN", () => {
    expect(labels("select * from |")).toContain("users");
    const ranked = at("select * from sales.orders o join |").filter((s) => s.kind === "table").sort((a, b) => a.rank - b.rank);
    expect(ranked[0]).toMatchObject({ label: "users", insert: "users" });
  });
  it("writes the join condition from the foreign key", () => expect(at("select * from sales.orders o join users u on |")[0].insert).toBe("o.user_id = u.id"));
  it("works in the statement under the cursor only", () => {
    const names = labels("select * from users; select | from sales.orders");
    expect(names).toContain("user_id");
    expect(names).not.toContain("email");
  });
});

describe("redactSecrets", () => {
  it("masks passwords and leaves everything else", () => {
    expect(redactSecrets("create role a login password 'it''s secret' valid until '2030'")).toBe("create role a login password '***' valid until '2030'");
    expect(redactSecrets("select dblink('host=x password=hunter2 user=y')")).toBe("select dblink('host=x password=*** user=y')");
    expect(redactSecrets("select 'postgres://bob:hunter2@db/x'")).toBe("select 'postgres://bob:***@db/x'");
    expect(redactSecrets("select password from users where note = 'x'")).toBe("select password from users where note = 'x'");
  });
});
