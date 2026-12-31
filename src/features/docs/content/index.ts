import type { Slug } from "../pages";
import type { Section } from "../parts";
import { databases, mariadb, mongodb, mysql, postgresql, sqlite } from "./databases";
import { charts, explorer, overview, queryHistory, relationships, schemaDesigner, shortcuts, sqlPlayground } from "./features";
import { dropBackup, helperCommands, helperRules, localDatabases, onThisComputer, pasteStructure } from "./local";
import { account, configuration, limits, readingAndWriting, security, selfHosting, troubleshooting } from "./running";
import { connections, howItWorks, quickStart } from "./start";

/** What each page says. A page without words, or words without a page, doesn't compile. */
export const CONTENT: Record<Slug, Section[]> = {
  "quick-start": quickStart, "how-it-works": howItWorks, connections,
  databases, postgresql, mysql, mariadb, mongodb, sqlite,
  "local-databases": localDatabases, "on-this-computer": onThisComputer, "helper-commands": helperCommands, "helper-rules": helperRules, "paste-structure": pasteStructure, "drop-backup": dropBackup,
  overview, explorer, relationships, "schema-designer": schemaDesigner, "sql-playground": sqlPlayground, charts, "query-history": queryHistory, shortcuts,
  "reading-and-writing": readingAndWriting, security, "self-hosting": selfHosting, configuration, account, limits, troubleshooting,
};
