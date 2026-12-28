import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SettingsPage } from "@/features/settings/settings-page";
import { currentUser } from "@/server/auth/session";

export const metadata: Metadata = { title: "Settings" };

export default async function Page() {
  const user = await currentUser();
  if (!user) redirect("/sign-in");
  return <SettingsPage user={{ name: user.name, email: user.email }} />;
}
