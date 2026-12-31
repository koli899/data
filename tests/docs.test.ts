import { readFileSync } from "node:fs";
import { isValidElement } from "react";
import { describe, expect, it } from "vitest";
import { STARTERS } from "@/features/connections/starters";
import { CONTENT } from "@/features/docs/content";
import { MONGO_READS, MONGO_WRITES } from "@/features/docs/content/databases";
import { FOUND_ON } from "@/features/docs/content/local";
import { HelperCommand } from "@/features/docs/figures/helper-command";
import { commandFor, EXAMPLE, type Choice, type Place } from "@/features/docs/figures/helper-lines";
import { URLS } from "@/features/docs/figures/url-examples";
import { verdict } from "@/features/docs/figures/verdict";
import { EXAMPLES } from "@/features/docs/figures/write-guard";
import { ALSO, entries } from "@/features/docs/index-entries";
import { ENGINE_PAGE, GROUPS, LEADS_TO, PAGES, pageAt, type Slug } from "@/features/docs/pages";
import { Code } from "@/features/docs/parts";
import { marked, searchDocs, snippet } from "@/features/docs/search";
import { flat, linksIn, textOf } from "@/features/docs/text";
import { parseConnectionUrl } from "@/shared/connection";
import { ENGINES } from "@/shared/engines";
import { readLine } from "@/local/helper/arguments";
import { isMethod } from "@/shared/mongo/classify";
import { classify, splitStatements } from "@/shared/sql";

const slugs = PAGES.map((p) => p.slug);
const ids = (slug: Slug) => flat(CONTENT[slug]).map((s) => s.id);

/** Every element of a type, wherever it is. */
function find(node: unknown, type: unknown): Record<string, unknown>[] {
  if (Array.isArray(node)) return node.flatMap((n) => find(n, type));
  if (!node || typeof node !== "object") return [];
  if (isValidElement<Record<string, unknown>>(node)) return [...(node.type === type ? [node.props] : []), ...Object.values(node.props).flatMap((n) => find(n, type))];
  return Object.values(node).flatMap((n) => find(n, type));
}
const examples = slugs.flatMap((slug) => find(CONTENT[slug], Code).map((c) => ({ slug, lang: c.lang, text: String(c.children) })));

describe("pages", () => {
  it("lists each page once", () => expect(new Set(slugs).size).toBe(slugs.length));
  it.each(slugs)("%s has text under headings of its own", (slug) => {
    const sections = flat(CONTENT[slug]);
    expect(sections.length).toBeGreaterThan(0);
    expect(new Set(sections.map((s) => s.id)).size).toBe(sections.length);
    for (const s of sections) { expect(s.id).toMatch(/^[a-z0-9-]+$/); expect(textOf(s.body), `${slug}#${s.id}`).not.toBe(""); }
  });
  it.each(slugs)("%s only links to pages and headings that exist", (slug) => {
    for (const { to, at } of linksIn(CONTENT[slug])) {
      expect(slugs, `${slug} links to ${to}`).toContain(to);
      if (at) expect(ids(to as Slug), `${slug} links to ${to}#${at}`).toContain(at);
    }
  });
  it("draws lines on the map only between pages that exist, and to every page", () => {
    const ends = Object.values(LEADS_TO).flat();
    for (const slug of [...Object.keys(LEADS_TO), ...ends]) expect(pageAt(slug), slug).toBeDefined();
    for (const slug of slugs) expect(LEADS_TO[slug]?.length || ends.includes(slug), slug).toBeTruthy();
  });
  it("has a page for every database that works", () => {
    for (const e of ENGINES) expect(Boolean(ENGINE_PAGE[e.id]), e.label).toBe(e.available);
    for (const slug of Object.values(ENGINE_PAGE)) expect(GROUPS.find((g) => g.id === "databases")!.pages.map((p) => p.slug)).toContain(slug);
  });
  it("sends the front page's and the figures' links to headings that exist", () => {
    const home = readFileSync("src/app/docs/page.tsx", "utf8");
    const tasks = [...home.matchAll(/to: "([\w-]+)"(?:, at: "([\w-]+)")?/g)];
    expect(tasks.length).toBeGreaterThan(3);
    for (const [, to, at] of tasks) { expect(slugs).toContain(to); if (at) expect(ids(to as Slug), `${to}#${at}`).toContain(at); }
  });
});

describe("what the pages say is what the app does", () => {
  it("lists the same settings as .env.example", () => {
    const names = (text: string) => [...new Set(text.match(/USEQUERY_[A-Z_]+/g))].sort();
    const file = readFileSync(".env.example", "utf8").split("\n").filter((l) => /^USEQUERY_/.test(l)).join("\n");
    const settings = CONTENT.configuration.find((s) => s.id === "settings")!;
    expect(names(textOf(settings.body))).toEqual(names(file));
  });
  it("names MongoDB methods that exist, on the right side", () => {
    for (const name of [...MONGO_READS, ...MONGO_WRITES]) expect(isMethod({ collection: "orders" }, name), name).toBe(true);
    const call = (name: string) => classify(name === "explain" ? "db.orders.find({}).explain()" : `db.orders.${name}(${name === "aggregate" ? "[]" : "{}"})`, "mongo").readOnly;
    for (const name of MONGO_READS) expect(call(name), name).toBe(true);
    for (const name of MONGO_WRITES) expect(call(name), name).toBe(false);
  });
  it("shows statements that the editor can read", () => {
    // Users are made in mongosh, not in the app.
    const shell = examples.filter((e) => e.lang === "mongo" && !e.text.includes("getSiblingDB")), sql = examples.filter((e) => e.lang === "sql");
    expect(shell.length).toBeGreaterThan(0);
    expect(sql.length).toBeGreaterThan(3);
    for (const { slug, text } of shell) for (const s of splitStatements(text, "mongo")) expect(classify(s.text, "mongo").verb, `${slug}: ${s.text}`).not.toBe("");
    for (const { slug, text } of sql) for (const s of splitStatements(text)) expect(classify(s.text).verb, `${slug}: ${s.text}`).toMatch(/^(select|with|create|grant|alter|insert|update|delete|explain)$/);
  });
  it("explains URLs the way the form reads them", () => {
    for (const { id, parts } of URLS) {
      const url = parts.map((p) => p.text).join(""), read = parseConnectionUrl(url);
      expect(read, url).toMatchObject({ engine: id, database: id === "sqlite" ? "shop.db" : "shop" });
      if (id === "sqlite") continue;
      expect(read).toMatchObject({ username: "reader", password: "s3cret", host: "db.example.com", port: ENGINES.find((e) => e.id === id)!.defaultPort });
    }
    const [postgres, mysql, mongo] = URLS.map((u) => parseConnectionUrl(u.parts.map((p) => p.text).join("")));
    expect([postgres?.sslMode, mysql?.sslMode, mongo?.authSource]).toEqual(["require", "verify-full", "admin"]);
  });
  it("gives the helper's command for every language and system", () => {
    const choices = ["node", ...STARTERS.map((s) => s.id), "none"] as Choice[];
    expect(find(CONTENT["helper-commands"], HelperCommand).map((c) => c.choice)).toEqual(choices);
    const code = "ABCD-EFGH-JKMN-PQRS";
    for (const choice of choices) for (const place of ["powershell", "mac", "linux"] as Place[]) {
      const command = commandFor(choice, place, EXAMPLE.site), at = command.lastIndexOf(EXAMPLE.code);
      expect(at, command).toBeGreaterThan(-1);
      // With a real code in it, the end of each command is what the helper asks for.
      expect(readLine(command.slice(at).replace(EXAMPLE.code, code)), command).toEqual({ code, site: EXAMPLE.site, writes: false, network: false });
      expect(() => readLine(command.slice(at)), command).toThrow("The code is missing");
    }
  });
  it("names the ports and the options that the helper has", () => {
    const probes = [...readFileSync("src/local/helper/detect.ts", "utf8").matchAll(/ports: \[([\d, ]+)\]/g)].map((m) => m[1].split(", ").map(Number));
    expect(Object.values(FOUND_ON)).toEqual(probes);
    const options = (text: string) => [...new Set(text.match(/--[a-z][a-z-]+/g))].sort();
    expect(options(textOf(CONTENT["helper-commands"].find((s) => s.id === "use")!.body))).toEqual(options(readFileSync("src/local/helper/arguments.ts", "utf8")));
  });
  it("judges the examples of the write check as they are described", () => {
    expect(EXAMPLES.map((e) => verdict(e.sql, false))).toEqual(["runs", "refused", "refused", "refused"]);
    expect(EXAMPLES.map((e) => verdict(e.sql, true))).toEqual(["runs", "asks", "warns", "asks"]);
    expect([verdict("", true), verdict("-- nothing", false), verdict("SELECT 1; DROP TABLE a", true)]).toEqual(["nothing", "nothing", "warns"]);
  });
});

describe("search", () => {
  const all = entries();
  const first = (query: string, on?: string) => { const h = searchDocs(all, query, on)[0]; return h && `${h.slug}#${h.id}`; };
  it("knows every page and every heading", () => {
    for (const slug of slugs) expect(all.filter((e) => e.slug === slug).map((e) => e.id)).toEqual(["", ...ids(slug)]);
  });
  it("keeps the cells of a table apart, and sentences together", () => {
    const text = (slug: Slug, id: string) => all.find((e) => e.slug === slug && e.id === id)!.text;
    expect(text("configuration", "settings")).toContain("USEQUERY_TRUST_PROXY Reads the visitor’s address from X-Forwarded-For. Only behind");
    expect(text("quick-start", "sample")).toContain("On the Connections page, choose Just looking? Open the sample database. If you");
    for (const e of all) expect(e.text, `${e.slug}#${e.id}`).not.toMatch(/undefined|\[object|[a-z][.?!][A-Z][a-z]/);
  });
  it("puts what someone means first", () => {
    expect(first("mysql")).toBe("mysql#");
    expect(first("limits")).toBe("limits#");
    expect(first("export")).toBe("explorer#export");
    expect(first("encryption key")).toBe("configuration#key");
    expect(first("USEQUERY_DATA_DIR")).toBe("configuration#settings");
    expect(first("allow-writes")).toBe("helper-rules#writes");
  });
  it("knows the words people use", () => {
    for (const at of Object.keys(ALSO)) { const [slug, id] = at.split("#"); expect(ids(slug as Slug), at).toContain(id); }
    const meant = { "dark mode": "account#appearance", timeout: "limits#time", atlas: "mongodb#connect", helper: "on-this-computer#start", "python command": "helper-commands#python", xampp: "on-this-computer#choose", "drag and drop": "drop-backup#steps", uninstall: "helper-rules#remove", docker: "on-this-computer#docker", csv: "explorer#export", refused: "troubleshooting#messages", backups: "self-hosting#backups", join: "sql-playground#write", "sign up": "quick-start#account", port: "databases#compare" };
    const wrong = Object.entries(meant).filter(([query, at]) => !searchDocs(all, query).slice(0, 3).some((h) => `${h.slug}#${h.id}` === at)).map(([query]) => `${query}: ${searchDocs(all, query).slice(0, 4).map((h) => `${h.slug}#${h.id}`)}`);
    expect(wrong).toEqual([]);
  });
  it("prefers the page someone is on when others are as good", () => {
    expect(first("read only user", "mysql")).toBe("mysql#read-only-user");
    expect(first("read only user", "mongodb")).toBe("mongodb#read-only-user");
    expect(first("encryption key", "mysql")).toBe("configuration#key");
  });
  it("needs every word, and takes odd ones as they are", () => {
    expect(searchDocs(all, "mysql zebra")).toEqual([]);
    expect(searchDocs(all, "   ")).toEqual([]);
    expect(() => searchDocs(all, "a.*( [\\ $")).not.toThrow();
  });
  it("cuts a snippet between words and marks what was looked for", () => {
    const text = "One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty";
    expect(snippet(text, ["fourteen"], 40)).toBe("…nine ten eleven twelve thirteen fourteen…");
    expect(snippet("Short.", ["short"])).toBe("Short.");
    expect(marked("Read the (reader)", "read (")).toEqual([{ text: "Read", hit: true }, { text: " the ", hit: false }, { text: "(", hit: true }, { text: "read", hit: true }, { text: "er)", hit: false }]);
  });
});
