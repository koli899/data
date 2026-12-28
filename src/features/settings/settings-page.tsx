"use client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { Page } from "@/components/shell/page";
import { setTheme, THEMES, useTheme } from "@/components/theme";
import { Button } from "@/components/ui/button";
import { Badge, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Field, Input, PasswordInput } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { api, ApiError, errorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { passwordInput, profileInput, type ActivityEntry, type SessionEntry } from "@/shared/account";
import { formatRelative, plural } from "@/shared/format";
import { ROW_LIMITS } from "@/shared/query";
import { useSql } from "@/stores/sql";

export function SettingsPage({ user }: { user: { name: string; email: string } }) {
  return (
    <Page title="Settings" className="max-w-3xl">
      <Section title="Appearance" note="Applies to this browser."><Appearance /></Section>
      <Section title="SQL Playground" note="Used for every new run."><QueryDefaults /></Section>
      <Section title="Profile" note="Your name is shown only to you."><Profile user={user} /></Section>
      <Section title="Password" note="Changing it signs out your other devices."><Password /></Section>
      <Section title="Devices" note="Where you're signed in."><Sessions /></Section>
      <Section title="Activity" note="Security-related events on your account."><Activity /></Section>
    </Page>
  );
}

const Section = ({ title, note, children }: { title: string; note: string; children: ReactNode }) => (
  <section className="grid gap-x-10 gap-y-4 border-t border-line py-7 first:border-0 first:pt-0 md:grid-cols-[11rem_minmax(0,1fr)]">
    <div><h2 className="text-base font-semibold">{title}</h2><p className="mt-0.5 text-xs text-ink-2">{note}</p></div>
    <div className="min-w-0">{children}</div>
  </section>
);

/** Miniatures are drawn from fixed colours so each shows its own theme, whichever is active. */
function Appearance() {
  const theme = useTheme();
  const look = { light: ["#f2f5f5", "#ffffff", "#dbe0e0", "#222b2d"], dark: ["#101415", "#1a1f20", "#30383a", "#eef2f2"] } as const;
  const mini = ([bg, panel, line, ink]: readonly string[], clip?: string) => (
    <span className="absolute inset-0 flex gap-1.5 p-2" style={{ background: bg, clipPath: clip }}>
      <span className="flex w-1/4 flex-col gap-1 pt-1">{[70, 90, 55].map((w) => <span key={w} className="h-1 rounded-full" style={{ width: `${w}%`, background: line }} />)}</span>
      <span className="flex flex-1 flex-col gap-1 rounded-[4px] p-1.5" style={{ background: panel }}><span className="h-1.5 w-1/2 rounded-full" style={{ background: ink }} /><span className="mt-auto h-2 rounded-[2px]" style={{ background: "#0f8a78" }} /><span className="h-2 w-4/5 rounded-[2px]" style={{ background: "#c26a2e" }} /></span>
    </span>
  );
  return (
    <div role="radiogroup" aria-label="Theme" className="grid max-w-md grid-cols-3 gap-3">
      {THEMES.map((t) => (
        <button key={t.value} type="button" role="radio" aria-checked={theme === t.value} onClick={() => setTheme(t.value)} className="group rounded-lg text-left">
          <span className={cn("relative block h-[4.5rem] overflow-hidden rounded-lg shadow-[0_0_0_1px_var(--line-strong)] transition-shadow", theme === t.value && "shadow-[0_0_0_2px_var(--verdigris)]")}>
            {t.value === "system" ? <>{mini(look.light)}{mini(look.dark, "polygon(58% 0, 100% 0, 100% 100%, 42% 100%)")}</> : mini(look[t.value])}
          </span>
          <span className="mt-1.5 flex items-center gap-1.5 text-sm">{t.label}{theme === t.value && <Check className="size-3.5 text-verdigris" />}</span>
        </button>
      ))}
    </div>
  );
}

function QueryDefaults() {
  const limit = useSql((s) => s.limit), timeoutMs = useSql((s) => s.timeoutMs), set = useSql((s) => s.set);
  return (
    <div className="grid max-w-md grid-cols-2 gap-3">
      <Field label="Row limit">{(p) => <Select id={p.id} value={String(limit)} onValueChange={(v) => set({ limit: Number(v) })} options={ROW_LIMITS.map((n) => ({ value: String(n), label: `${n} rows` }))} />}</Field>
      <Field label="Time limit">{(p) => <Select id={p.id} value={String(timeoutMs)} onValueChange={(v) => set({ timeoutMs: Number(v) })} options={[5, 30, 60, 120].map((n) => ({ value: String(n * 1000), label: `${n} seconds` }))} />}</Field>
    </div>
  );
}

function Profile({ user }: { user: { name: string; email: string } }) {
  const router = useRouter();
  const form = useForm({ resolver: zodResolver(profileInput), defaultValues: { name: user.name } });
  const save = useMutation({
    mutationFn: (body: { name: string }) => api("/account", { method: "PATCH", body }),
    onSuccess: (_, body) => { form.reset(body); router.refresh(); toast.success("Name saved"); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="flex max-w-md flex-col gap-4">
      <Field label="Name" error={form.formState.errors.name?.message}>{(p) => <Input {...p} autoComplete="name" {...form.register("name")} />}</Field>
      <Field label="Email" hint="Used to sign in. It can't be changed here.">{(p) => <Input {...p} value={user.email} readOnly className="text-ink-2" />}</Field>
      <Button type="submit" variant="primary" className="self-start" loading={save.isPending} disabled={!form.formState.isDirty}>Save name</Button>
    </form>
  );
}

function Password() {
  const client = useQueryClient();
  const form = useForm({ resolver: zodResolver(passwordInput), defaultValues: { current: "", next: "" } });
  const save = useMutation({
    mutationFn: (body: { current: string; next: string }) => api<{ endedSessions: number }>("/account/password", { body }),
    onSuccess: ({ endedSessions }) => { form.reset(); void client.invalidateQueries({ queryKey: ["account"] }); toast.success("Password changed", { description: endedSessions ? `${plural(endedSessions, "other device")} signed out.` : undefined }); },
    onError: (e) => { const fields = e instanceof ApiError ? e.detail.fields : undefined; if (fields?.current) form.setError("current", { message: fields.current }); else toast.error(errorMessage(e)); },
  });
  const { errors } = form.formState;
  return (
    <form onSubmit={form.handleSubmit((v) => save.mutate(v))} className="flex max-w-md flex-col gap-4">
      <Field label="Current password" error={errors.current?.message}>{(p) => <PasswordInput {...p} autoComplete="current-password" {...form.register("current")} />}</Field>
      <Field label="New password" hint="At least 10 characters." error={errors.next?.message}>{(p) => <PasswordInput {...p} autoComplete="new-password" {...form.register("next")} />}</Field>
      <Button type="submit" className="self-start" loading={save.isPending}>Change password</Button>
    </form>
  );
}

function device(agent: string | null) {
  if (!agent) return "Unknown device";
  const browser = /Edg\//.test(agent) ? "Edge" : /Firefox\//.test(agent) ? "Firefox" : /OPR\//.test(agent) ? "Opera" : /Chrome\//.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : "Browser";
  const system = /iPhone|iPad/.test(agent) ? "iOS" : /Android/.test(agent) ? "Android" : /Mac OS X/.test(agent) ? "macOS" : /Windows/.test(agent) ? "Windows" : /Linux/.test(agent) ? "Linux" : null;
  return system ? `${browser} on ${system}` : browser;
}
const Lines = () => <div className="space-y-3">{["w-2/3", "w-1/2"].map((w) => <Skeleton key={w} className={cn("h-4", w)} />)}</div>;

function Sessions() {
  const client = useQueryClient();
  const list = useQuery({ queryKey: ["account", "sessions"], queryFn: () => api<SessionEntry[]>("/account/sessions") });
  const end = useMutation({
    mutationFn: () => api<{ ended: number }>("/account/sessions", { method: "DELETE" }),
    onSuccess: ({ ended }) => { void client.invalidateQueries({ queryKey: ["account"] }); toast.success(`${plural(ended, "device")} signed out`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (list.isPending) return <Lines />;
  if (list.isError) return <ErrorState className="py-4" title="Devices didn't load" onRetry={() => void list.refetch()}>{errorMessage(list.error)}</ErrorState>;
  const others = list.data.filter((s) => !s.current).length;
  return (
    <>
      <ul className="divide-y divide-line">{list.data.map((s, i) => <li key={i} className="flex items-center gap-3 py-2.5 first:pt-0"><span className="text-sm">{device(s.userAgent)}</span>{s.current && <Badge tone="ok">This device</Badge>}<span className="ml-auto text-xs text-ink-3">Signed in {formatRelative(s.createdAt)}</span></li>)}</ul>
      {others > 0 && <Button size="sm" className="mt-2" loading={end.isPending} onClick={() => end.mutate()}><LogOut /> Sign out {plural(others, "other device")}</Button>}
    </>
  );
}

const ACTIONS: Record<string, string> = {
  "account.created": "Account created", "account.password_changed": "Password changed", "account.updated": "Profile updated", "connection.created": "Connection added", "connection.deleted": "Connection deleted", "connection.tested": "Connection tested",
  "connection.updated": "Connection edited", "connection.writes_enabled": "Writes turned on", "data.exported": "Data exported", "query.write": "Data or schema changed", "query.write_blocked": "Write blocked", "session.ended": "Signed out", "session.failed": "Failed sign-in", "session.started": "Signed in",
};

function Activity() {
  const list = useQuery({ queryKey: ["account", "activity"], queryFn: () => api<ActivityEntry[]>("/activity") });
  if (list.isPending) return <Lines />;
  if (list.isError) return <ErrorState className="py-4" title="Activity didn't load" onRetry={() => void list.refetch()}>{errorMessage(list.error)}</ErrorState>;
  return (
    <ul className="max-h-80 divide-y divide-line overflow-y-auto">
      {list.data.map((a) => (
        <li key={a.id} className="flex flex-wrap items-baseline gap-x-3 py-2 first:pt-0">
          <span className={cn("text-sm", ["session.failed", "query.write_blocked"].includes(a.action) && "text-danger")}>{ACTIONS[a.action] ?? a.action}</span>
          {a.detail && <span className="min-w-0 truncate font-mono text-xs text-ink-3">{a.detail}</span>}
          <span className="ml-auto text-xs text-ink-3" title={new Date(a.createdAt).toLocaleString()}>{formatRelative(a.createdAt)}</span>
        </li>
      ))}
    </ul>
  );
}
