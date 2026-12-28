import Link from "next/link";
import { Wordmark } from "@/components/brand";
import { ThemeMenu } from "@/components/theme";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-panel">
      <header className="flex h-14 items-center justify-between px-4 md:px-6">
        <Link href="/" className="rounded-md"><Wordmark /></Link>
        <ThemeMenu />
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pb-20 pt-[12vh]">{children}</main>
    </div>
  );
}
