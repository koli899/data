import { Fragment } from "react";
import { cn } from "@/lib/utils";

const TOKEN = /(--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:[^']|'')*')|("(?:[^"]|"")*"|`(?:[^`]|``)*`)|\b(\d+(?:\.\d+)?)\b|\b(select|from|where|join|left|right|inner|outer|full|cross|lateral|on|and|or|not|null|is|in|as|with|group|order|by|having|limit|offset|distinct|union|all|case|when|then|else|end|create|table|view|index|unique|primary|foreign|key|references|constraint|check|default|generated|always|identity|using|comment|column|values|insert|into|update|set|delete|cascade|restrict|asc|desc|nulls|last|first|between|like|ilike|exists|true|false|materialized|stored|alter|add|drop|type|schema|if|over|partition|recursive|returning|explain|unsigned|auto_increment|engine|charset|interval|fulltext|spatial|enforced)\b/gi;

/** Statements of MongoDB's shell. A word before a colon is a field, and one that starts with $ an operator. */
const SHELL_TOKEN = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:[^"\\\n]|\\.)*"(?!\s*:)|'(?:[^'\\\n]|\\.)*'(?!\s*:))|("(?:[^"\\\n]|\\.)*")|\b(\d+(?:\.\d+)?)\b|(\$[A-Za-z]\w*|\b(?:true|false|null)\b|\b[A-Za-z]\w*(?=\())/g;
const isShell = (text: string) => /^\s*(?:\/\/[^\n]*\s*)*(?:db\s*[.[]|show\s)/.test(text);

/** Read-only statements with light highlighting. The editor itself is Monaco. */
export function SqlCode({ sql, className }: { sql: string; className?: string }) {
  const parts: { text: string; tone?: string }[] = [];
  let last = 0;
  for (const m of sql.matchAll(isShell(sql) ? SHELL_TOKEN : TOKEN)) {
    if (m.index > last) parts.push({ text: sql.slice(last, m.index) });
    parts.push({ text: m[0], tone: m[1] ? "text-ink-3" : m[2] ? "text-verdigris" : m[4] ? "text-copper" : m[5] ? "font-medium text-ink" : undefined });
    last = m.index + m[0].length;
  }
  parts.push({ text: sql.slice(last) });
  return (
    <pre className={cn("overflow-auto font-mono text-xs leading-5 text-ink-2", className)}>
      <code>{parts.map((p, i) => (p.tone ? <span key={i} className={p.tone}>{p.text}</span> : <Fragment key={i}>{p.text}</Fragment>))}</code>
    </pre>
  );
}
