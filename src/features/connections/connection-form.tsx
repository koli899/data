"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, CircleCheck, CircleX, Database, ShieldAlert } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/controls";
import { Badge } from "@/components/ui/feedback";
import { Field, Input, Label, PasswordInput, Textarea } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { api, ApiError, errorMessage } from "@/lib/api";
import { keys } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { CONNECTION_COLORS, CONNECTION_STATES, connectionForm, detectProvider, isFile, isSrv, NO_SERVER, parseConnectionUrl, type ConnectionDto, type ConnectionReport } from "@/shared/connection";
import { ENGINES, engineInfo, WORKING_ENGINES } from "@/shared/engines";
import { ConnectionPath, type PathState } from "./connection-path";
import { FileField } from "./file-field";

type Values = z.input<typeof connectionForm>;
type Output = z.output<typeof connectionForm>;

const check = zodResolver(connectionForm);
/** A file has no address. Whatever was typed there before stays in the form, but isn't checked or sent. */
const resolver: typeof check = (values, context, options) => check(isFile(values.engine) ? { ...values, ...NO_SERVER, password: "", sslCa: undefined } : values, context, options);

/** On a phone the buttons are pinned over the end of the form, which is where the answer appears. */
const reveal = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });
const ABOVE_BUTTONS = "max-lg:scroll-mb-40";

const withoutEnding = (file: string) => file.split("/").at(-1)!.replace(/(?!^)\.\w+$/, "").slice(0, 60);

const SSL_OPTIONS = [
  { value: "prefer", label: "Prefer", hint: "Encrypt if offered" },
  { value: "require", label: "Require", hint: "Encrypt, don't verify" },
  { value: "verify-full", label: "Verify", hint: "Check the certificate" },
  { value: "disable", label: "Off", hint: "Never encrypt" },
];

const CONNECTION_FIELDS = ["engine", "host", "port", "database", "username", "password", "authSource", "sslMode", "sslCa"] as const;

type Props = {
  editing?: ConnectionDto;
  onDone: (connection: ConnectionDto) => void;
  /** Set when the helper opens the database, instead of Quarry's server. */
  helper?: { writes: boolean };
  preset?: Partial<Pick<Values, "engine" | "host" | "port" | "database" | "username">>;
  /** The server may not reach this address, but the helper might. */
  onLocal?: (values: Props["preset"]) => void;
};

export function ConnectionForm({ editing, onDone, helper, preset, onLocal }: Props) {
  const client = useQueryClient();
  const form = useForm<Values, unknown, Output>({
    resolver,
    defaultValues: editing
      ? { ...editing, password: undefined, sslCa: undefined }
      : { name: "", engine: "postgres", host: "", port: 5432, database: "", username: "", password: "", authSource: "", sslMode: "prefer", color: 1, allowWrites: false, ...preset, ...(preset?.database ? { name: preset.database.slice(0, 60) } : {}) },
  });
  const { errors } = form.formState;
  const [engine, host, port, database, sslMode, color] = useWatch({ control: form.control, name: ["engine", "host", "port", "database", "sslMode", "color"] });
  const file = isFile(engine), mongo = engine === "mongodb", srv = isSrv({ engine, port: String(port) });
  const provider = file ? null : detectProvider(host ?? "");
  const [url, setUrl] = useState("");
  const [urlNote, setUrlNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [advanced, setAdvanced] = useState(Boolean(editing && (editing.sslMode === "verify-full" || editing.allowWrites || editing.authSource)));
  const autoNamed = useRef(!editing);

  const at = helper ? "/local" : "";
  const payload = (v: Output) => ({ ...v, allowWrites: v.allowWrites && (!helper || helper.writes), password: editing && !v.password ? undefined : (v.password ?? "") });

  const showServerErrors = (e: unknown) => {
    if (e instanceof ApiError) for (const [name, message] of Object.entries(e.detail.fields ?? {})) form.setError(name as keyof Values, { message });
  };
  const test = useMutation({
    mutationFn: (v: Output) => {
      const { name: _name, ...rest } = payload(v);
      return api<ConnectionReport>(`${at}/connections/test`, { body: { ...rest, connectionId: editing?.id } });
    },
    onError: showServerErrors,
  });
  const save = useMutation({
    mutationFn: (v: Output) => api<ConnectionDto>(editing ? `/connections/${editing.id}` : `${at}/connections`, { method: editing ? "PATCH" : "POST", body: payload(v) }),
    onSuccess: async (saved) => {
      await client.invalidateQueries({ queryKey: keys.connections });
      client.removeQueries({ queryKey: keys.health(saved.id) });
      client.removeQueries({ queryKey: keys.snapshot(saved.id) });
      toast.success(editing ? "Connection updated" : `Connected to ${saved.name}`);
      onDone(saved);
    },
    onError: (e) => { showServerErrors(e); toast.error(errorMessage(e)); },
  });

  // Any change to the address makes an earlier result meaningless.
  const invalidate = () => { if (test.data || test.error) test.reset(); };

  const chooseEngine = (id: ConnectionDto["engine"]) => {
    const { defaultPort } = engineInfo(id);
    // The name of a database isn't the name of a file.
    if (isFile(id) !== isFile(form.getValues("engine"))) form.setValue("database", "");
    form.setValue("engine", id, { shouldDirty: true });
    if (defaultPort) form.setValue("port", defaultPort);
    form.clearErrors();
    invalidate();
  };
  const nameAfter = (name: string) => {
    if (autoNamed.current) form.setValue("name", withoutEnding(name), { shouldValidate: Boolean(name) });
    invalidate();
  };
  const pickFile = (name: string) => {
    form.setValue("database", name, { shouldValidate: true, shouldDirty: true });
    nameAfter(name);
  };

  const applyUrl = (text: string) => {
    const parsed = parseConnectionUrl(text);
    if (!parsed) {
      setUrl(text);
      setUrlNote(text.trim() ? { tone: "error", text: "This doesn't look like a database URL. It should start with something like postgresql:// or mysql://" } : null);
      return;
    }
    if (helper && isFile(parsed.engine)) {
      setUrl(text);
      return setUrlNote({ tone: "error", text: "The helper can't open SQLite files yet. It works with PostgreSQL, MySQL, MariaDB and MongoDB." });
    }
    invalidate();
    const set = <K extends keyof Values>(name: K, value: Values[K]) => form.setValue(name, value as never, { shouldValidate: Boolean(value), shouldDirty: true });
    chooseEngine(parsed.engine);
    if (parsed.host) set("host", parsed.host);
    if (parsed.port || isSrv({ engine: parsed.engine, port: parsed.port ?? "" })) set("port", parsed.port!);
    // For MongoDB, a part that isn't in the address means something too: no user, or no encryption asked for.
    const whole = parsed.engine === "mongodb";
    if (whole || parsed.database) set("database", parsed.database);
    if (whole || parsed.username) set("username", parsed.username);
    if (whole || parsed.password) set("password", parsed.password);
    if (parsed.sslMode) set("sslMode", parsed.sslMode);
    else if (parsed.provider) set("sslMode", parsed.engine === "mongodb" ? "verify-full" : "require");
    else if (whole) set("sslMode", "prefer");
    set("authSource", parsed.authSource ?? "");
    if (parsed.authSource) setAdvanced(true);
    if (isFile(parsed.engine)) {
      if (autoNamed.current) set("name", withoutEnding(parsed.database));
      setUrl(`sqlite:${parsed.database}`);
      return setUrlNote({ tone: "ok", text: "This is a SQLite file. The fields below are filled in." });
    }
    if (autoNamed.current) set("name", parsed.provider ? `${parsed.provider} ${parsed.database}`.trim() : parsed.database || parsed.host);
    // Don't leave a readable password sitting in the URL box.
    const scheme = isSrv({ engine: parsed.engine, port: parsed.port ?? "" }) ? "mongodb+srv" : engineInfo(parsed.engine).schemes[0];
    setUrl(`${scheme}://${parsed.username}${parsed.password ? ":••••••" : ""}${parsed.username ? "@" : ""}${parsed.host}${parsed.port && !parsed.host.includes(",") ? `:${parsed.port}` : ""}/${parsed.database}`);
    setUrlNote(
      engineInfo(parsed.engine).available
        ? { tone: "ok", text: `${parsed.provider?.startsWith(engineInfo(parsed.engine).label) ? parsed.provider : `${engineInfo(parsed.engine).label}${parsed.provider ? ` on ${parsed.provider}` : ""}`} detected. The fields below are filled in.` }
        : { tone: "error", text: `This is a ${engineInfo(parsed.engine).label} URL. Quarry connects to ${WORKING_ENGINES} so far.` },
    );
  };

  const connect = form.handleSubmit(async (v) => {
    const report = test.data?.state === "connected" ? test.data : await test.mutateAsync(v).catch(() => null);
    if (report?.state === "connected") save.mutate(v);
  });

  /** The test found the server but not the database, and says which there are. */
  const openDatabase = (name: string) => {
    test.reset();
    form.setValue("database", name, { shouldValidate: true, shouldDirty: true });
    if (autoNamed.current) form.setValue("name", (provider ? `${provider} ${name}` : name).slice(0, 60), { shouldValidate: true });
    void form.handleSubmit((v) => test.mutate(v))();
  };
  /** Port 0 stands for an address that DNS turns into servers. */
  const switchDns = (on: boolean) => {
    form.setValue("port", on ? 0 : engineInfo("mongodb").defaultPort!, { shouldValidate: true, shouldDirty: true });
    // These addresses always use encryption.
    if (on && form.getValues("sslMode") === "prefer") form.setValue("sslMode", "verify-full");
    invalidate();
  };

  /** Hosts often call MariaDB "MySQL". The test finds out, and this puts it right. */
  const switchTo = (id: ConnectionDto["engine"]) => {
    form.setValue("engine", id, { shouldDirty: true });
    if (urlNote) setUrlNote({ tone: "ok", text: `Switched to ${engineInfo(id).label}. The other fields stay as they are.` });
    void form.handleSubmit((v) => test.mutate(v))();
  };

  const report = test.data;
  const answer = useRef<HTMLDivElement>(null);
  useEffect(() => { if (test.data || test.isError) reveal(answer.current); }, [test.data, test.isError]);
  const path: PathState = test.isPending ? "testing" : report ? (report.state === "connected" ? "ok" : report.databases && !database ? "idle" : "failed") : test.isError ? "failed" : "idle";
  const reg = (name: keyof Values) => form.register(name, { onChange: (CONNECTION_FIELDS as readonly string[]).includes(name) ? invalidate : undefined });
  /** Through the helper, three fields are enough: the name follows the database. */
  const nameLike = (text: string) => { const name = text.trim().slice(0, 60); if (autoNamed.current) form.setValue("name", name, { shouldValidate: Boolean(name) }); };
  const supported = engineInfo(engine).available;

  return (
    <form noValidate onSubmit={connect} className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="flex min-w-0 flex-col gap-5">
        {!editing && (
          <Field label="Connection URL" error={urlNote?.tone === "error" ? urlNote.text : undefined} hint={urlNote?.text ?? "Paste it here and the rest fills itself in."}>
            {(p) => (
              <Input {...p} value={url} autoFocus={!preset?.port} spellCheck={false} autoCapitalize="off" autoComplete="off" placeholder={engineInfo(engine).example} className="h-10 font-mono text-xs"
                onChange={(e) => applyUrl(e.target.value)} onFocus={(e) => e.target.select()} />
            )}
          </Field>
        )}
        <fieldset>
          <legend className="mb-1.5 text-xs font-medium text-ink-2">Engine</legend>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3" role="radiogroup" aria-label="Database engine">
            {ENGINES.filter((e) => !helper || !isFile(e.id)).map((e) => (
              <button key={e.id} type="button" role="radio" aria-checked={engine === e.id} disabled={!e.available}
                onClick={() => chooseEngine(e.id)}
                className={cn("flex h-9 items-center justify-between rounded-md border border-line px-2.5 text-sm transition-colors pointer-coarse:h-11", e.available ? "bg-raised hover:border-line-strong" : "text-ink-3", engine === e.id && "border-ink ring-1 ring-ink")}
              >
                {e.label}{!e.available && <span className="text-2xs">Planned</span>}
              </button>
            ))}
          </div>
        </fieldset>
        {file ? <FileField value={database ?? ""} error={errors.database?.message} onPick={pickFile} onType={nameAfter} input={form.register("database")} /> : (<>
          <div className={cn("grid gap-3", !srv && "grid-cols-[minmax(0,1fr)_6rem]")}>
            <Field label="Host" error={errors.host?.message} aside={provider && <Badge tone="verdigris">{provider}</Badge>} hint={mongo && !srv ? "For a replica set, separate the servers with commas." : undefined}>{(p) => <Input {...p} {...reg("host")} placeholder={srv ? "cluster0.abcde.mongodb.net" : "db.example.com"} spellCheck={false} autoCapitalize="off" />}</Field>
            {!srv && <Field label="Port" error={errors.port?.message}>{(p) => <Input {...p} {...reg("port")} inputMode="numeric" className="tnum" />}</Field>}
          </div>
          {mongo && (
            <div className="flex items-start justify-between gap-6">
              <div>
                <Label htmlFor="use-dns" className="text-sm text-ink">Find the servers through DNS</Label>
                <p className="text-xs text-ink-2">For addresses that start with <span className="font-mono">mongodb+srv://</span>, as Atlas gives them.</p>
              </div>
              <Switch id="use-dns" checked={srv} onCheckedChange={switchDns} />
            </div>
          )}
          <Field label="Database" error={errors.database?.message} hint={mongo ? "Not sure? Leave it empty and test the connection to see which there are." : undefined}>{(p) => <Input {...p} {...reg("database")} onInput={helper && !editing ? (e) => nameLike(e.currentTarget.value) : undefined} autoFocus={Boolean(preset?.port)} placeholder={engine === "postgres" ? "postgres" : "my_app"} spellCheck={false} autoCapitalize="off" />}</Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Username" aside={mongo && <span className="text-xs text-ink-3">Optional</span>} error={errors.username?.message}>{(p) => <Input {...p} {...reg("username")} spellCheck={false} autoCapitalize="off" autoComplete="off" />}</Field>
            <Field label="Password" error={errors.password?.message} hint={editing && helper ? "The helper forgets it when it stops." : undefined}>{(p) => <PasswordInput {...p} {...reg("password")} autoComplete="new-password" placeholder={editing && !helper ? "Leave empty to keep it" : ""} />}</Field>
          </div>
        </>)}
        <div className={cn("grid gap-3", !file && "sm:grid-cols-2")}>
          <Field label="Name" error={errors.name?.message}>{(p) => <Input {...p} {...form.register("name", { onChange: () => { autoNamed.current = false; } })} placeholder="Production" />}</Field>
          {!file && <Field label="SSL" hint={SSL_OPTIONS.find((o) => o.value === sslMode)?.hint}>
            {(p) => <Controller control={form.control} name="sslMode" render={({ field }) => <Select id={p.id} value={field.value} onValueChange={(v) => { field.onChange(v); invalidate(); if (v === "verify-full") setAdvanced(true); }} options={SSL_OPTIONS.map(({ value, label }) => ({ value, label }))} />} />}
          </Field>}
        </div>
        <div>
          <button type="button" onClick={() => setAdvanced((a) => !a)} aria-expanded={advanced} className="flex items-center gap-1 rounded text-xs font-medium text-ink-2 hover:text-ink">
            <ChevronRight className={cn("size-3.5 transition-transform", advanced && "rotate-90")} /> More options
          </button>
          <AnimatePresence initial={false}>
            {advanced && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2, ease: [0.22, 0.8, 0.28, 1] }} className="-mx-1 overflow-hidden px-1">
                <div className="flex flex-col gap-5 pb-1 pt-4">
                  <div>
                    <Label asChild><span>Colour</span></Label>
                    <div className="mt-2 flex gap-2" role="radiogroup" aria-label="Connection colour">
                      {CONNECTION_COLORS.map((c) => (
                        <button key={c} type="button" role="radio" aria-checked={Number(color) === c} aria-label={`Colour ${c}`} onClick={() => form.setValue("color", c)}
                          className={cn("size-6 rounded-md ring-offset-2 ring-offset-raised transition-shadow", Number(color) === c && "ring-2 ring-ink")} style={{ background: `var(--series-${c})` }} />
                      ))}
                    </div>
                  </div>
                  {!file && sslMode === "verify-full" && (
                    <Field label="CA certificate" hint={editing?.hasCa ? "A certificate is saved. Paste a new one to replace it." : "PEM format. Leave empty for a publicly trusted certificate."}>
                      {(p) => <Textarea {...p} {...reg("sslCa")} spellCheck={false} className="font-mono text-xs" placeholder="-----BEGIN CERTIFICATE-----" />}
                    </Field>
                  )}
                  {mongo && (
                    <Field label="Sign-in database" error={errors.authSource?.message} hint="The database that holds this user. Leave it empty and Quarry finds out.">
                      {(p) => <Input {...p} {...reg("authSource")} placeholder="admin" spellCheck={false} autoCapitalize="off" />}
                    </Field>
                  )}
                  <div className="flex items-start justify-between gap-6">
                    <div>
                      <Label htmlFor="allow-writes" className="text-sm text-ink">Allow writes</Label>
                      <p className="text-xs text-ink-2">{helper && !helper.writes ? <>The helper was started for reading only. To use this, stop it and start it again with <code className="font-mono">--allow-writes</code> at the end of the command.</> : <>Off by default. When on, each {mongo ? "insert, update, delete or change to a collection" : "INSERT, UPDATE, DELETE or schema change"} still asks you to confirm.</>}</p>
                    </div>
                    <Controller control={form.control} name="allowWrites" render={({ field }) => <Switch id="allow-writes" checked={Boolean(field.value) && (!helper || helper.writes)} disabled={helper && !helper.writes} onCheckedChange={field.onChange} />} />
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      <div className="flex flex-col gap-5 lg:border-l lg:border-line lg:pl-8">
        <div className="hidden lg:block"><ConnectionPath state={path} helper={Boolean(helper)} file={file} host={host} database={database} encrypted={report?.encrypted ?? null} /></div>
        <div ref={answer} aria-live="polite" className={cn("empty:hidden", ABOVE_BUTTONS)}>
          <AnimatePresence mode="wait" initial={false}>
            {(report || test.isError) && (
              <motion.div key={report?.state ?? "error"} ref={reveal} className={ABOVE_BUTTONS} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
                {report?.state === "connected" ? <Connected report={report} engine={engine} /> : report?.databases && !database ? <Databases names={report.databases} message={report.message} onPick={openDatabase} /> : (
                  <div className="rounded-lg bg-danger-soft p-3">
                    <p className="flex items-center gap-1.5 text-sm font-medium text-danger"><CircleX className="size-4" /> {report ? CONNECTION_STATES[report.state].label : "Couldn't run the test"}</p>
                    <p className="mt-1 text-xs text-ink-2">{report?.message ?? errorMessage(test.error)}</p>
                    {report?.actual && engineInfo(report.actual).available && (
                      <Button size="sm" className="mt-3" onClick={() => switchTo(report.actual!)}>Use {engineInfo(report.actual).label}</Button>
                    )}
                    {report?.state === "blocked" && onLocal && (
                      <Button size="sm" className="mt-3" onClick={() => { const [e, h, p, d, u] = form.getValues(["engine", "host", "port", "database", "username"]); onLocal({ engine: e, host: h, port: p, database: d, username: u }); }}>Open it through the helper</Button>
                    )}
                    {report?.databases && <DatabaseList names={report.databases} onPick={openDatabase} />}
                    {report && !["unsupported", "wrong_engine", "blocked", "file_outside"].includes(report.state) && (
                      <button type="button" className="mt-2 text-xs font-medium underline underline-offset-4" onClick={form.handleSubmit((v) => save.mutate(v))}>Save without connecting</button>
                    )}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <div className="sticky bottom-0 mt-auto flex flex-col gap-2 bg-panel in-[[role=dialog]]:bg-raised lg:-mb-5 lg:pb-5 lg:pt-3 max-lg:-mx-5 max-lg:border-t max-lg:border-line max-lg:px-5 max-lg:py-3">
          <Button type="submit" variant="primary" size="lg" disabled={!supported} loading={save.isPending || (test.isPending && form.formState.isSubmitting)}>{editing ? "Save changes" : "Connect"}</Button>
          <Button size="lg" disabled={!supported || save.isPending} loading={test.isPending && !form.formState.isSubmitting} onClick={form.handleSubmit((v) => test.mutate(v))}>Test connection</Button>
        </div>
      </div>
    </form>
  );
}

const SHOWN_DATABASES = 8;
/** One click fills in the database and tests again. */
function DatabaseList({ names, onPick }: { names: string[]; onPick: (name: string) => void }) {
  const [all, setAll] = useState(false);
  if (!names.length) return null;
  return (
    <ul aria-label="Databases on this server" className="mt-3 flex flex-wrap gap-1.5">
      {(all ? names : names.slice(0, SHOWN_DATABASES)).map((name) => (
        <li key={name} className="min-w-0"><Button size="sm" className="max-w-full" onClick={() => onPick(name)}><Database /><span className="truncate">{name}</span></Button></li>
      ))}
      {!all && names.length > SHOWN_DATABASES && <li><Button size="sm" variant="ghost" onClick={() => setAll(true)}>{names.length - SHOWN_DATABASES} more</Button></li>}
    </ul>
  );
}

/** The database was left empty on purpose, so this is an answer and not a failure. */
function Databases({ names, message, onPick }: { names: string[]; message: string; onPick: (name: string) => void }) {
  return (
    <div className="rounded-lg border border-line bg-canvas p-3">
      <p className="flex items-center gap-1.5 text-sm font-medium"><CircleCheck className="size-4 text-ok" /> The server answers</p>
      <p className="mt-1 text-xs text-ink-2">{message}</p>
      <DatabaseList names={names} onPick={onPick} />
    </div>
  );
}

function Connected({ report, engine }: { report: ConnectionReport; engine: ConnectionDto["engine"] }) {
  return (
    <div className="flex flex-col gap-2.5">
      <div className="rounded-lg bg-ok-soft p-3">
        <p className="flex items-center gap-1.5 text-sm font-medium text-ok"><CircleCheck className="size-4" /> Connected</p>
        <p className="tnum mt-1 text-xs text-ink-2">{engineInfo(engine).label} {report.version}, answered in {report.latencyMs} ms{report.encrypted === null ? "" : report.encrypted ? ", encrypted" : ", not encrypted"}.</p>
      </div>
      {report.canWrite && (
        <div className="rounded-lg bg-warn-soft p-3 text-xs text-ink-2">
          <p className="mb-0.5 flex items-center gap-1.5 text-sm font-medium text-warn"><ShieldAlert className="size-4" /> This user can write</p>
          Quarry keeps the connection read-only, but a read-only database user is safer.
        </div>
      )}
    </div>
  );
}
