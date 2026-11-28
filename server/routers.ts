import { COOKIE_NAME } from "@shared/const";
import { TRPCError } from "@trpc/server";
import { AiRequestSchema } from "@shared/aiContract";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";
import { AI_MODEL, suggestEdit, takeToken } from "./ai/proxy";

export const appRouter = router({
  // all api routes live under /api/ so the gateway routes them correctly
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),
  ai: router({
    status: publicProcedure.query(() => ({
      available: Boolean(process.env.MANUS_API_KEY && process.env.MANUS_API_URL),
      model: AI_MODEL(),
    })),
    suggest: publicProcedure.input(AiRequestSchema).mutation(async ({ input, ctx }) => {
      const fwd = ctx.req.headers["x-forwarded-for"];
      const key =
        (Array.isArray(fwd) ? fwd[0] : fwd?.split(",")[0]) || ctx.req.socket.remoteAddress || "anon";
      if (!takeToken(key.trim())) {
        throw new TRPCError({
          code: "TOO_MANY_REQUESTS",
          message: "AI rate limit reached. Try again in a few seconds.",
        });
      }
      return suggestEdit(input);
    }),
  }),
});
export type AppRouter = typeof appRouter;
