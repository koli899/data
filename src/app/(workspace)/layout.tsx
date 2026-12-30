import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/app-shell";
import { currentUser } from "@/server/auth/session";
import { listConnections } from "@/server/services/connections";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (!user) redirect("/sign-in");
  return (
    <AppShell user={{ id: user.id, name: user.name, email: user.email }} connections={listConnections(user.id)}>
      {children}
    </AppShell>
  );
}
