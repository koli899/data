"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Database, Ellipsis, Pencil, Plus, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { EngineChip } from "@/components/db/glyphs";
import { StatusDot, useConnectionState } from "@/components/db/status";
import { Page } from "@/components/shell/page";
import { Button } from "@/components/ui/button";
import { Confirm, Dialog } from "@/components/ui/dialog";
import { Badge, Skeleton } from "@/components/ui/feedback";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { api, errorMessage } from "@/lib/api";
import { useUrlState } from "@/lib/hooks";
import { keys, useConnections, useReconnect } from "@/lib/queries";
import { BRAND } from "@/shared/brand";
import { hasSettings, placeOf, stateLabel, type ConnectionDto } from "@/shared/connection";
import { formatRelative } from "@/shared/format";
import { ComputerPanel } from "./computer-panel";
import { ConnectionForm } from "./connection-form";
import { NewConnection } from "./new-connection";

export function ConnectionsPage() {
  const { data: connections = [], complete } = useConnections();
  const [params, setParams] = useUrlState();
  const router = useRouter();
  const [removing, setRemoving] = useState<ConnectionDto | null>(null);
  const editing = connections.find((c) => c.id === params.get("edit"));
  const creating = params.get("new") === "1";
  const closeForm = () => setParams({ new: null, edit: null, how: null });
  const finish = (saved: ConnectionDto) => (editing ? closeForm() : router.push(`/db/${saved.id}/overview`));

  // Someone may only have databases that this browser knows about.
  if (!connections.length && !complete) return <Page title="Connections"><Skeleton className="h-16" /></Page>;
  if (!connections.length) {
    return (
      <Page title="Connect your first database" description={`${BRAND.name} reads its structure and draws it for you. Nothing in it is changed.`} className="max-w-4xl">
        <SampleBanner />
        <div className="mt-8"><NewConnection onDone={finish} /></div>
      </Page>
    );
  }
  return (
    <Page
      title="Connections"
      description={connections.some((c) => c.local) ? "Passwords are encrypted on the server, or kept by the helper on your computer. They're never stored in this browser." : "Passwords are encrypted on the server and never sent back to this browser."}
      actions={<>
        {!connections.some((c) => c.isSample) && <SampleButton />}
        <Button variant="primary" onClick={() => setParams({ new: "1" })}><Plus /> New connection</Button>
      </>}
    >
      <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line">
        <AnimatePresence initial={false}>
          {connections.map((c) => <Row key={c.id} connection={c} onEdit={() => setParams({ edit: c.id })} onRemove={() => setRemoving(c)} />)}
        </AnimatePresence>
      </ul>
      <Dialog open={creating || Boolean(editing)} onOpenChange={(o) => !o && closeForm()} title={editing ? `Edit ${editing.name}` : "New connection"} className="sm:max-w-4xl">
        {!editing ? <NewConnection onDone={finish} /> : editing.local ? <ComputerPanel key={editing.id} editing={editing} onDone={finish} /> : <ConnectionForm key={editing.id} editing={editing} onDone={finish} />}
      </Dialog>
      <RemoveDialog connection={removing} onClose={() => setRemoving(null)} />
    </Page>
  );
}

function Row({ connection: c, onEdit, onRemove }: { connection: ConnectionDto; onEdit: () => void; onRemove: () => void }) {
  const { state, message } = useConnectionState(c.id);
  const reconnect = useReconnect();
  const shown = reconnect.isPending ? "connecting" : state;
  const label = stateLabel(shown, c);
  const down = shown !== "connected" && shown !== "connecting";
  const retry = () => reconnect.mutate(c.id, { onSuccess: (r) => (r.state === "connected" ? toast.success(`${c.name} is connected`) : toast.error(r.message)), onError: (e) => toast.error(errorMessage(e)) });
  return (
    <motion.li layout="position" exit={{ opacity: 0 }} className="group relative flex items-center gap-3 bg-panel px-3.5 py-3 transition-colors hover:bg-hover md:gap-4 md:px-4">
      <EngineChip engine={c.engine} color={c.color} className="size-8 text-xs" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <Link href={`/db/${c.id}/overview`} className="truncate text-base font-medium outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-verdigris">{c.name}</Link>
          {c.isSample && <Badge>Sample</Badge>}
          {c.local && <Badge tone="verdigris">{c.local === "helper" ? "This computer" : c.local === "copy" ? "Copy" : "Structure"}</Badge>}
          {c.allowWrites && <Badge tone="warn">Writes on</Badge>}
        </div>
        <p className="truncate text-xs text-ink-3">{c.isSample ? "A fictional coffee importer, built in" : <span className="font-mono">{placeOf(c)}</span>}</p>
        {down && <p className="mt-1 text-xs text-ink-2 md:hidden">{message}</p>}
      </div>
      <div className="hidden w-56 shrink-0 md:block">
        <p className="flex items-center gap-2 text-sm"><StatusDot state={shown} /> {label}</p>
        <p className="truncate pl-4 text-xs text-ink-3" title={down ? message : undefined}>{down ? message : c.local === "copy" || c.local === "structure" ? `Added ${formatRelative(c.createdAt)}` : c.lastConnectedAt ? `Used ${formatRelative(c.lastConnectedAt)}` : "Not used yet"}</p>
      </div>
      <StatusDot state={shown} className="md:hidden" />
      <div className="relative z-10 flex items-center gap-1">
        {down && (shown === "locked" || shown === "helper_missing" || shown === "helper_blocked" ? <Button size="sm" onClick={onEdit} className="hidden sm:inline-flex">{shown === "locked" ? "Enter password" : "Start helper"}</Button> : <Button size="sm" onClick={retry} loading={reconnect.isPending} className="hidden sm:inline-flex">Reconnect</Button>)}
        <Menu>
          <MenuTrigger asChild><Button variant="ghost" size="icon" aria-label={`Actions for ${c.name}`}><Ellipsis /></Button></MenuTrigger>
          <MenuContent align="end">
            {(c.isSample || hasSettings(c)) && <MenuItem onSelect={retry}><RefreshCw /> Reconnect</MenuItem>}
            {hasSettings(c) && <MenuItem onSelect={onEdit}><Pencil /> Edit</MenuItem>}
            {(c.isSample || hasSettings(c)) && <MenuSeparator />}
            <MenuItem danger onSelect={onRemove}><Trash2 /> {c.isSample ? "Remove" : "Delete"}</MenuItem>
          </MenuContent>
        </Menu>
      </div>
    </motion.li>
  );
}

function RemoveDialog({ connection, onClose }: { connection: ConnectionDto | null; onClose: () => void }) {
  const client = useQueryClient();
  const remove = useMutation({
    mutationFn: (id: string) => api(`/connections/${id}`, { method: "DELETE" }),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: keys.connections }); toast.success("Connection deleted"); onClose(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Confirm
      open={Boolean(connection)} onOpenChange={(o) => !o && onClose()} danger loading={remove.isPending}
      title={`Delete ${connection?.name ?? ""}?`} confirmLabel="Delete connection"
      description={connection?.local === "copy" ? "This removes the copy and its saved queries from this browser. The backup file and the original database aren't touched." : connection?.local === "structure" ? "This removes the structure and its saved queries from this browser. The database itself isn't touched." : "This removes the saved credentials and saved queries from this app. The database itself isn't touched."}
      onConfirm={() => connection && remove.mutate(connection.id)}
    />
  );
}

function useSample() {
  const client = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: () => api<ConnectionDto>("/connections/sample", { method: "POST" }),
    onSuccess: async (c) => { await client.invalidateQueries({ queryKey: keys.connections }); router.push(`/db/${c.id}/overview`); },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

function SampleButton() {
  const sample = useSample();
  return <Button loading={sample.isPending} onClick={() => sample.mutate()}>{!sample.isPending && <Sparkles />} Add sample data</Button>;
}

function SampleBanner() {
  const sample = useSample();
  return (
    <button type="button" onClick={() => sample.mutate()} disabled={sample.isPending} className="group flex w-full items-center gap-4 rounded-lg border border-line bg-canvas p-4 text-left transition-colors hover:border-line-strong">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-copper-soft text-copper"><Database className="size-4.5" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-base font-medium">Just looking? Open the sample database</span>
        <span className="block text-sm text-ink-2">A fictional coffee importer: 22 tables, 180,000 rows, running on real PostgreSQL inside the app.</span>
      </span>
      <ArrowRight className="size-4 text-ink-3 transition-transform group-hover:translate-x-0.5 group-hover:text-ink" />
    </button>
  );
}
