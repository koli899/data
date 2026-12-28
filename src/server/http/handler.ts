import "server-only";
import type { z } from "zod";
import { currentUser, type SessionUser } from "../auth/session";
import { env } from "../env";
import { rateLimit, type LimitName } from "../security/rate-limit";
import { AppError, errorResponse } from "./errors";

type Params = Record<string, string>;
type Ctx<B, U> = { request: Request; params: Params; body: B; user: U; ip: string };
type Options<S extends z.ZodType> = { body?: S; limit?: LimitName };

const MAX_BODY = 1_000_000;

export function clientIp(request: Request): string {
  const forwarded = env.trustProxy ? request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() : null;
  return forwarded || "local";
}

/** Cross-site requests can't change anything, even if a cookie comes along. */
function assertSameOrigin(request: Request) {
  if (request.method === "GET" || request.method === "HEAD") return;
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") throw new AppError("forbidden", "Cross-site requests are not allowed.");
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (origin && host && new URL(origin).host !== host) throw new AppError("forbidden", "Cross-site requests are not allowed.");
}

async function readBody<S extends z.ZodType>(request: Request, schema: S | undefined): Promise<z.output<S>> {
  if (!schema) return undefined as z.output<S>;
  if (!request.headers.get("content-type")?.includes("application/json")) throw new AppError("invalid", "Send JSON.");
  const text = await request.text();
  if (text.length > MAX_BODY) throw new AppError("invalid", "The request is too large.");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new AppError("invalid", "The request is not valid JSON.");
  }
  return schema.parse(json);
}

const wrap = <S extends z.ZodType>(
  options: Options<S>,
  resolve: () => Promise<SessionUser | null>,
  run: (ctx: Ctx<z.output<S>, SessionUser | null>) => Promise<unknown>,
) =>
  async (request: Request, context: { params: Promise<Params> }): Promise<Response> => {
    try {
      assertSameOrigin(request);
      const ip = clientIp(request);
      const user = await resolve();
      if (options.limit) rateLimit(options.limit, user?.id ?? ip);
      const body = await readBody(request, options.body);
      const result = await run({ request, params: (await context.params) ?? {}, body, user, ip });
      if (result instanceof Response) return result;
      return Response.json(result ?? { ok: true }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return errorResponse(error);
    }
  };

/** Every data route uses this. No session means no handler. */
export function authed<S extends z.ZodType>(options: Options<S>, run: (ctx: Ctx<z.output<S>, SessionUser>) => Promise<unknown>) {
  return wrap(
    options,
    async () => {
      const user = await currentUser();
      if (!user) throw new AppError("unauthorized", "Sign in to continue.");
      return user;
    },
    (ctx) => run(ctx as Ctx<z.output<S>, SessionUser>),
  );
}

export function open<S extends z.ZodType>(options: Options<S>, run: (ctx: Ctx<z.output<S>, null>) => Promise<unknown>) {
  return wrap(options, async () => null, (ctx) => run(ctx as Ctx<z.output<S>, null>));
}
