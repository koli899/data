import { entries } from "@/features/docs/index-entries";

// The texts only change with a new version of the app, so this is made once, when it is built.
export const dynamic = "force-static";
export const GET = () => Response.json(entries());
