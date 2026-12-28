import { redirect } from "next/navigation";

export default async function ConnectionIndex({ params }: PageProps<"/db/[connectionId]">) {
  redirect(`/db/${(await params).connectionId}/overview`);
}
