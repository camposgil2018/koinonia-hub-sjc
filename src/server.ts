import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!body.includes('"unhandled":true') || !body.includes('"message":"HTTPError"')) {
    return response;
  }

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

// Vercel has no Lovable Cloud service-role key. Keep the existing Lovable
// server functions as the authorization boundary and forward only their RPCs.
// Never forward Vercel protection cookies, administrative credentials or
// arbitrary destinations. The original app remains unchanged when disabled.
const LOVABLE_ORIGIN = "https://koinonia-hub-sjc.lovable.app";
const SERVER_FUNCTION_PREFIX = "/_serverFn/";

async function forwardLovableServerFunction(request: Request): Promise<Response> {
  const source = new URL(request.url);
  const target = new URL(LOVABLE_ORIGIN);
  target.pathname = source.pathname;
  // The TanStack GET protocol sends only the serialized payload. Do not
  // forward preview protection tokens or other unrelated query parameters.
  const payload = source.searchParams.get("payload");
  if (payload !== null) target.searchParams.set("payload", payload);
  if (request.method !== "GET" && request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }
  const headers = new Headers();
  request.headers.forEach((value, name) => {
    if (
      ["authorization", "accept", "content-type", "origin", "x-tsr-serverfn"].includes(name)
    ) {
      headers.set(name, value);
    } else if (name === "referer") {
      try {
        headers.set(name, new URL(value).origin + "/");
      } catch {
        // Omit invalid or non-URL referrers.
      }
    }
  });

  const response = await fetch(target, {
    method: request.method,
    headers,
    body: request.method === "POST" ? await request.arrayBuffer() : undefined,
    redirect: "manual",
    cache: "no-store",
  });
  if (response.status >= 300 && response.status < 400) {
    return new Response("Backend redirect not allowed", {
      status: 502,
      headers: { "cache-control": "private, no-store" },
    });
  }
  const responseHeaders = new Headers({
    "cache-control": "private, no-store, max-age=0",
    "x-koinonia-backend": "lovable-cloud",
  });
  response.headers.forEach((value, name) => {
    if (name === "content-type" || name.startsWith("x-tsr-") || name.startsWith("x-tss-")) {
      responseHeaders.set(name, value);
    }
  });
  return new Response(response.body, { status: response.status, headers: responseHeaders });
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    try {
      if (
        process.env['KOINONIA_LOVABLE_SERVER_PROXY'] === '1' &&
        new URL(request.url).pathname.startsWith(SERVER_FUNCTION_PREFIX)
      ) {
        return await forwardLovableServerFunction(request);
      }
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      return await normalizeCatastrophicSsrResponse(response);
    } catch (error) {
      console.error(error);
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};
