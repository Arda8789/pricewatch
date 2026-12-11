import { after } from "next/server";
import { dispatch } from "@/server/api";
import { drainAfterRequestEnabled, drainBriefly } from "@/server/jobs/serverless";

export const maxDuration = 300;

async function handler(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const res = await dispatch(req, "/" + path.join("/"));
  // Sunucusuz kurulumda kuyruktaki işler (senkron, tarama) yanıt gönderildikten sonra işlenir.
  if (drainAfterRequestEnabled()) after(() => drainBriefly());
  return res;
}

export { handler as GET, handler as POST, handler as PUT, handler as DELETE, handler as PATCH };
