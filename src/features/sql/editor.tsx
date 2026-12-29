"use client";
import Editor, { loader, type OnMount } from "@monaco-editor/react";
import type * as Monaco from "monaco-editor";
import { useEffect, useRef } from "react";
import { Skeleton } from "@/components/ui/feedback";
import { useResolvedTheme } from "@/components/theme";
import type { DatabaseSnapshot } from "@/shared/metadata";
import { dialectOf, lineAndColumn, splitStatements, type Dialect } from "@/shared/sql";
import type { Failure } from "@/stores/sql";
import { complete, type Suggestion } from "./completion";
import { completeShell } from "./completion-mongo";

loader.config({ paths: { vs: "/vendor/vs" } });

type Api = typeof Monaco;
export type EditorHandle = { statement: () => { text: string; start: number } | null; focus: () => void; reveal: (line: number, column: number) => void };

/** The provider is registered once for the page and reads whichever schema is on screen. */
let current: DatabaseSnapshot | null = null;
const split = (sql: string) => splitStatements(sql, current ? dialectOf(current.engine) : "postgres");
const LANGUAGE: Record<Dialect, string> = { postgres: "pgsql", mysql: "mysql", sqlite: "sql", mongo: "mongo" };
let registered = false;

/** Words Postgres doesn't reserve, so Monaco's grammar leaves them plain. They read as keywords all the same. */
const MORE_KEYWORDS = ["ADD", "ALTER", "ALWAYS", "BEGIN", "BY", "CASCADE", "COMMENT", "COMMIT", "DELETE", "DROP", "EXPLAIN", "GENERATED", "IDENTITY", "IF", "INDEX", "INSERT", "KEY", "MATERIALIZED", "OVER", "PARTITION", "RECURSIVE", "RENAME", "ROLLBACK", "SCHEMA", "SET", "TRUNCATE", "TYPE", "UPDATE", "VALUES", "VIEW"];
async function extendGrammar(monaco: Api) {
  const entry = monaco.languages.getLanguages().find((l) => l.id === "pgsql") as { loader?: () => Promise<{ language: Monaco.languages.IMonarchLanguage }> } | undefined;
  const language = (await entry?.loader?.())?.language;
  if (language && Array.isArray(language.keywords)) monaco.languages.setMonarchTokensProvider("pgsql", { ...language, keywords: [...language.keywords, ...MORE_KEYWORDS] });
}
/** MongoDB's shell is written like JavaScript, but Monaco's JavaScript comes with a checker that would complain about it. So only the colours are borrowed. */
const OPERATORS = "$match $group $sort $project $limit $skip $unwind $lookup $set $unset $count $sample $facet $out $merge $unionWith $setWindowFields $bucket $bucketAuto $sortByCount $replaceRoot $replaceWith $graphLookup $addFields $eq $ne $gt $gte $lt $lte $in $nin $exists $type $regex $options $elemMatch $size $all $not $and $or $nor $expr $text $search $sum $avg $min $max $first $last $push $addToSet $inc $pull $rename $setOnInsert $dateTrunc $dateToString $cond $ifNull $toString $toDate $toDouble $round $add $subtract $multiply $divide $concat $literal $map $filter $documentNumber".split(" ");
async function addShell(monaco: Api) {
  monaco.languages.register({ id: "mongo" });
  type Loaded = { conf: Monaco.languages.LanguageConfiguration; language: Monaco.languages.IMonarchLanguage };
  const entry = monaco.languages.getLanguages().find((l) => l.id === "javascript") as { loader?: () => Promise<Loaded> } | undefined;
  const loaded = await entry?.loader?.();
  if (!loaded) return;
  monaco.languages.setMonarchTokensProvider("mongo", { ...loaded.language, keywords: ["true", "false", "null", "new", "db", "show", ...OPERATORS] });
  monaco.languages.setLanguageConfiguration("mongo", { ...loaded.conf, wordPattern: /[\w$]+/ });
}
const plainBrackets = (color: string) => Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`editorBracketHighlight.foreground${n}`, color]));

function setup(monaco: Api) {
  if (registered) return;
  registered = true;
  void extendGrammar(monaco).catch(() => {});
  void addShell(monaco).catch(() => {});
  const rules = (key: string, str: string, num: string, comment: string) => [
    { token: "keyword", foreground: key, fontStyle: "bold" }, { token: "operator.sql", foreground: key, fontStyle: "bold" }, { token: "string", foreground: str }, { token: "number", foreground: num },
    { token: "comment", foreground: comment }, { token: "predefined.sql", foreground: str }, { token: "string.sql", foreground: str }, { token: "number.sql", foreground: num }, { token: "comment.sql", foreground: comment },
    { token: "type.identifier.js", foreground: str }, { token: "regexp", foreground: str },
  ];
  monaco.editor.defineTheme("quarry-light", {
    base: "vs", inherit: true, rules: rules("22292b", "0b7466", "a8521b", "6c7678"),
    colors: { ...plainBrackets("#384245"), "editor.background": "#fdfefe", "editor.foreground": "#384245", "editorLineNumber.foreground": "#a5adaf", "editorLineNumber.activeForeground": "#384245", "editor.lineHighlightBackground": "#f3f6f6", "editor.lineHighlightBorder": "#00000000", "editor.selectionBackground": "#cfe6e1", "editorCursor.foreground": "#0b7466", "editorSuggestWidget.background": "#ffffff", "editorSuggestWidget.border": "#d9dede", "editorSuggestWidget.selectedBackground": "#e9eeee", "editorSuggestWidget.selectedForeground": "#1c2325", "editorSuggestWidget.highlightForeground": "#0b7466", "editorSuggestWidget.focusHighlightForeground": "#0b7466", "editorWidget.border": "#d9dede" },
  });
  monaco.editor.defineTheme("quarry-dark", {
    base: "vs-dark", inherit: true, rules: rules("e8eded", "57c4b0", "e29a62", "7f8b8d"),
    colors: { ...plainBrackets("#b9c3c4"), "editor.background": "#131819", "editor.foreground": "#b9c3c4", "editorLineNumber.foreground": "#566163", "editorLineNumber.activeForeground": "#b9c3c4", "editor.lineHighlightBackground": "#191f20", "editor.lineHighlightBorder": "#00000000", "editor.selectionBackground": "#21473f", "editorCursor.foreground": "#57c4b0", "editorSuggestWidget.background": "#1b2122", "editorSuggestWidget.border": "#2c3536", "editorSuggestWidget.selectedBackground": "#283031", "editorSuggestWidget.selectedForeground": "#ffffff", "editorSuggestWidget.highlightForeground": "#57c4b0", "editorSuggestWidget.focusHighlightForeground": "#57c4b0", "editorWidget.border": "#2c3536" },
  });
  const K = monaco.languages.CompletionItemKind;
  const kinds = { table: K.Struct, column: K.Field, schema: K.Module, keyword: K.Keyword, function: K.Function, join: K.Reference, operator: K.Operator };
  const item = (s: Suggestion, range: Monaco.IRange) => ({
    label: { label: s.label, description: s.detail }, insertText: s.insert, kind: kinds[s.kind], range, sortText: `${s.rank.toFixed(4).padStart(8, "0")}${s.label}`,
    insertTextRules: s.kind === "function" || s.kind === "operator" ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
  });
  monaco.languages.registerCompletionItemProvider("mongo", {
    triggerCharacters: [".", "$", '"', "{"],
    provideCompletionItems(model, position) {
      if (!current) return { suggestions: [] };
      const { items, typed } = completeShell(current, model.getValue(), model.getOffsetAt(position));
      const range = new monaco.Range(position.lineNumber, position.column - typed, position.lineNumber, position.column);
      return { suggestions: items.map((s) => ({ ...item(s, range), filterText: s.label })) };
    },
  });
  monaco.languages.registerCompletionItemProvider(Object.values(LANGUAGE).filter((l) => l !== "mongo"), {
    triggerCharacters: [".", " "],
    provideCompletionItems(model, position) {
      if (!current) return { suggestions: [] };
      const offset = model.getOffsetAt(position);
      const line = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      // A space only opens the list where a table or a join condition is expected.
      if (/\s$/.test(line) && !/\b(from|join|on|update|into)\s$/i.test(line)) return { suggestions: [] };
      const word = model.getWordUntilPosition(position);
      const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
      return {
        suggestions: complete(current, model.getValue(), offset).map((s) => ({ ...item(s, range), filterText: s.kind === "join" ? "" : s.label })),
      };
    },
  });
}

export function SqlEditor({ tabId, value, onChange, snapshot, failure, onRun, onSave, handleRef }: {
  tabId: string; value: string; onChange: (sql: string) => void; snapshot: DatabaseSnapshot; failure: Failure | null;
  onRun: () => void; onSave: () => void; handleRef: React.RefObject<EditorHandle | null>;
}) {
  const theme = useResolvedTheme();
  const editor = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const monaco = useRef<Api | null>(null);
  const actions = useRef({ onRun, onSave });
  useEffect(() => { actions.current = { onRun, onSave }; });
  useEffect(() => { current = snapshot; }, [snapshot]);

  useEffect(() => {
    const model = editor.current?.getModel();
    if (!model || !monaco.current) return;
    const { MarkerSeverity, editor: api } = monaco.current;
    if (!failure || failure.line === null) return api.setModelMarkers(model, "quarry", []);
    const word = model.getWordAtPosition({ lineNumber: Math.min(failure.line, model.getLineCount()), column: failure.column ?? 1 });
    const column = failure.column ?? 1;
    api.setModelMarkers(model, "quarry", [{ severity: MarkerSeverity.Error, message: [failure.message, failure.hint].filter(Boolean).join("\n"), startLineNumber: failure.line, endLineNumber: failure.line, startColumn: word?.startColumn ?? column, endColumn: word?.endColumn ?? column + 1 }]);
  }, [failure, tabId]);

  const onMount: OnMount = (instance, api) => {
    editor.current = instance;
    monaco.current = api as unknown as Api;
    handleRef.current = {
      statement: () => {
        const model = instance.getModel();
        if (!model) return null;
        const selection = instance.getSelection();
        if (selection && !selection.isEmpty()) {
          const raw = model.getValueInRange(selection);
          const start = model.getOffsetAt(selection.getStartPosition());
          return { text: raw, start };
        }
        const sql = model.getValue();
        const at = model.getOffsetAt(instance.getPosition() ?? { lineNumber: 1, column: 1 });
        const all = split(sql);
        return (all.find((s) => at <= s.end + 1) ?? all.at(-1)) ?? null;
      },
      focus: () => instance.focus(),
      reveal: (line, column) => { instance.setPosition({ lineNumber: line, column }); instance.revealLineInCenterIfOutsideViewport(line); instance.focus(); },
    };
    instance.addCommand(api.KeyMod.CtrlCmd | api.KeyCode.Enter, () => actions.current.onRun());
    instance.addCommand(api.KeyMod.CtrlCmd | api.KeyCode.KeyS, () => actions.current.onSave());

    // A quiet bar in the margin shows which statement will run.
    const marks = instance.createDecorationsCollection();
    const mark = () => {
      const model = instance.getModel();
      const target = model && split(model.getValue()).length > 1 ? handleRef.current?.statement() : null;
      if (!model || !target) return marks.clear();
      const a = model.getPositionAt(target.start), b = model.getPositionAt(target.start + target.text.length);
      marks.set([{ range: new api.Range(a.lineNumber, 1, b.lineNumber, 1), options: { isWholeLine: true, linesDecorationsClassName: "sql-target" } }]);
    };
    instance.onDidChangeCursorPosition(mark);
    instance.onDidChangeModelContent(mark);
    mark();
    // Glyph widths are measured before the web font arrives, which would leave the cursor off by a few pixels.
    void document.fonts.load('13px "Geist Mono Variable"').then(() => api.editor.remeasureFonts());
    if (matchMedia("(pointer: fine)").matches) instance.focus();
  };

  return (
    <Editor
      path={`quarry://${tabId}.sql`}
      language={LANGUAGE[dialectOf(snapshot.engine)]}
      theme={`quarry-${theme}`}
      value={value}
      onChange={(v) => onChange(v ?? "")}
      beforeMount={(m) => setup(m as unknown as Api)}
      onMount={onMount}
      saveViewState
      loading={<div className="w-full space-y-3 self-start p-5"><Skeleton className="h-3.5 w-2/5" /><Skeleton className="h-3.5 w-3/5" /><Skeleton className="h-3.5 w-1/3" /></div>}
      options={{
        fontFamily: '"Geist Mono Variable", ui-monospace, monospace', fontSize: 13, lineHeight: 21, minimap: { enabled: false }, scrollBeyondLastLine: false, automaticLayout: true,
        padding: { top: 12, bottom: 12 }, lineNumbersMinChars: 3, lineDecorationsWidth: 14, folding: false, glyphMargin: false, renderLineHighlight: "line", renderLineHighlightOnlyWhenFocus: true,
        overviewRulerLanes: 0, hideCursorInOverviewRuler: true, overviewRulerBorder: false, scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
        wordWrap: "on", tabSize: 2, quickSuggestions: { other: true, strings: snapshot.engine === "mongodb", comments: false }, suggest: { showWords: false, preview: false }, wordBasedSuggestions: "off", fixedOverflowWidgets: true,
        accessibilitySupport: "auto", ariaLabel: `${snapshot.engine === "mongodb" ? "Query" : "SQL"} editor. Press Control or Command and Enter to run.`, occurrencesHighlight: "off", contextmenu: false, stickyScroll: { enabled: false }, bracketPairColorization: { enabled: false }, unicodeHighlight: { ambiguousCharacters: false },
      }}
    />
  );
}

/** Turns an error position inside one statement into a line and column of the whole document. */
export const locate = (document: string, start: number, position: number | null) => (position === null ? { line: null, column: null } : lineAndColumn(document, start + position));
