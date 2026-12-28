import { authed } from "@/server/http/handler";
import { createSampleConnection } from "@/server/services/connections";

export const POST = authed({ limit: "connect" }, async ({ user }) => createSampleConnection(user.id));
