import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthForm } from "@/features/auth/auth-form";
import { currentUser } from "@/server/auth/session";

export const metadata: Metadata = { title: "Create account" };

export default async function Page() {
  if (await currentUser()) redirect("/connections");
  return <AuthForm mode="sign-up" />;
}
