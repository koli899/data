import "server-only";
import { CONTENT } from "./content";
import { GROUPS } from "./pages";
import { flat, textOf, type Entry } from "./text";

/** Other words for the same thing, by page and heading. A test checks that the headings exist. */
export const ALSO: Record<string, string> = {
  "quick-start#account": "sign up register",
  "quick-start#sample": "demo example data",
  "how-it-works#the-path": "architecture localhost",
  "connections#ssl": "tls encryption certificate",
  "connections#private-addresses": "localhost 127.0.0.1",
  "mongodb#connect": "atlas srv",
  "local-databases#why": "localhost my computer offline",
  "on-this-computer#start": "localhost helper agent usequery-connect",
  "on-this-computer#choose": "root postgres xampp default password",
  "helper-commands#node": "npx npm javascript typescript",
  "helper-commands#python": "pip django flask",
  "helper-commands#java": "jdk kotlin spring",
  "helper-commands#csharp": "dotnet .net",
  "helper-commands#php": "laravel xampp",
  "helper-commands#ruby": "rails",
  "helper-commands#none": "exe installer",
  "helper-rules#writes": "allow-writes edit insert update delete",
  "helper-rules#remove": "uninstall delete cache",
  "paste-structure#steps": "schema only query",
  "drop-backup#steps": "drag and drop import dump upload restore sql file",
  "explorer#export": "download csv json excel spreadsheet",
  "explorer#sort-and-filter": "where search order",
  "relationships#views": "erd er diagram schema",
  "sql-playground#write": "join autocomplete completion suggestions",
  "sql-playground#run": "timeout cancel",
  "charts#from-a-table": "graph plot bar line",
  "reading-and-writing#turn-on": "edit insert update delete rows write",
  "reading-and-writing#no-undo": "rollback transaction commit",
  "self-hosting#try-it": "install",
  "self-hosting#production": "deploy server",
  "self-hosting#backups": "backup backups restore",
  "configuration#settings": "environment variables env",
  "account#appearance": "dark mode light mode theme",
  "account#password": "change password sessions sign out",
  "limits#time": "timeout",
  "limits#rows": "maximum",
  "troubleshooting#messages": "error connection refused timed out timeout failed",
};

/** Everything search knows: the top of each page, then each of its headings. */
export const entries = (): Entry[] => GROUPS.flatMap((g) => g.pages.flatMap((p) => [
  { slug: p.slug, page: p.title, group: g.title, id: "", title: p.title, text: p.about },
  ...flat(CONTENT[p.slug]).map((s) => ({ slug: p.slug, page: p.title, group: g.title, id: s.id, title: s.title, text: textOf(s.body), also: ALSO[`${p.slug}#${s.id}`] })),
]));
