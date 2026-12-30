import { describe, expect, it } from "vitest";
import { createPostgresAdapter } from "@/server/adapters/postgres";
import { queryRequest } from "@/shared/query";
import { readStructure, STRUCTURE_SQL } from "@/shared/structure-paste";
import { testServer } from "./mysql-suite";

const small = {
  usequery: 1, info: [{ db: "app", usr: "me", version: "16.4", replica: false }], siblings: [], schemas: [{ name: "public", comment: null }],
  rels: [{ oid: 1, schema: "public", name: 'odd"name', kind: "r", comment: "a {brace} and a\nline", estimate: 5, live: null, size: 8192, index_size: 0, partitions: 0 }],
  cols: [{ rel: 1, name: "id", pos: 1, type: "integer", cat: "N", typ: "b", typname: "int4", notnull: true, def: null, gen: "", identity: "", enums: null, comment: null }],
  cons: [{ rel: 1, name: "pk", type: "p", cols: ["id"], def: "PRIMARY KEY (id)", target: null, target_cols: null, upd: " ", del: " " }],
  idxs: [{ rel: 1, name: "on_expression", method: "btree", cols: null, unique: false, primary: false, valid: true, pred: null, def: "", size: null, scans: null }],
  deps: [], views: [],
};
const json = JSON.stringify(small);

describe("a pasted structure", () => {
  it("is found in whatever a tool prints around it", () => {
    const wrapped = json.replace(/(.{80})/g, "$1\n");
    for (const input of [json, `  ${json}\n`, ` structure \n-----------\n ${json}\n(1 row)\n`, wrapped, wrapped.replaceAll("\n", "\r\n"), `structure\n"${json.replaceAll('"', '""')}"\n`]) {
      const { snapshot } = readStructure(input);
      expect(snapshot).toMatchObject({ engine: "postgres", database: "app" });
      expect(snapshot.tables[0]).toMatchObject({ name: 'odd"name', comment: "a {brace} and a\nline", primaryKey: ["id"] });
    }
  });

  it("explains what's wrong with anything else", () => {
    const refused = (input: string, message: string) => expect(() => readStructure(input), input.slice(0, 40)).toThrow(message);
    refused(STRUCTURE_SQL, "the query itself");
    refused("hello", "doesn't look like");
    refused(json.slice(0, -40), "cut off");
    refused('{"a": 1}', "isn't the result");
    refused(JSON.stringify({ ...small, rels: "none" }), "isn't the result");
  });
});

const { up, reader } = await testServer("postgres", 55432);
describe.runIf(up)("the query on a real server", () => {
  it("gives what a connection would have found", async () => {
    const adapter = await createPostgresAdapter(reader);
    try {
      const { rows } = await adapter.execute(queryRequest.parse({ runId: crypto.randomUUID(), sql: STRUCTURE_SQL }), new AbortController().signal);
      const { snapshot, definitions } = readStructure(rows[0][0]!);
      const direct = await adapter.introspect();
      expect(snapshot.tables.map((t) => t.id)).toEqual(direct.tables.map((t) => t.id));
      expect(snapshot.relations).toEqual(direct.relations);
      expect(snapshot.tables.map((t) => t.columns)).toEqual(direct.tables.map((t) => t.columns));
      expect(Object.keys(definitions).sort()).toEqual(direct.tables.filter((t) => t.kind === "view" || t.kind === "matview").map((t) => t.id).sort());
      expect(rows[0][0]).not.toContain("reader-password");
    } finally {
      await adapter.close();
    }
  });
});
