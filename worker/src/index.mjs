import { DurableObject } from "cloudflare:workers";

const headers = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
};
const json = (body, status = 200) => Response.json(body, { status, headers });
const expired = () => json({ error: "Start a new sign-in in Liner." }, 410);
const hex = (value) =>
  typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const random = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
const bytes = new TextEncoder();
function matches(a, b) {
  return (
    hex(a) &&
    hex(b) &&
    crypto.subtle.timingSafeEqual(bytes.encode(a), bytes.encode(b))
  );
}

// One object per login. The app holds the proof; only the browser on the
// same device receives the receipt. Neither alone can redeem a code.
export class Login extends DurableObject {
  async begin(port) {
    const proof = random();
    const expires = Date.now() + 180000;
    await this.ctx.storage.setAlarm(expires);
    await this.ctx.storage.put("login", { port, proof, expires });
    return proof;
  }
  async accept(code) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const flow = await this.ctx.storage.get("login");
      if (!flow || flow.expires <= Date.now() || flow.receipt) return null;
      const receipt = random();
      await this.ctx.storage.put("login", { ...flow, receipt, code });
      return { port: flow.port, receipt };
    });
  }
  async take(proof, receipt) {
    return this.ctx.blockConcurrencyWhile(async () => {
      const flow = await this.ctx.storage.get("login");
      if (
        !flow ||
        flow.expires <= Date.now() ||
        !matches(flow.proof, proof) ||
        !matches(flow.receipt, receipt)
      )
        return null;
      await this.ctx.storage.deleteAll();
      await this.ctx.storage.deleteAlarm();
      return { code: flow.code };
    });
  }
  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}

function session(env, state) {
  if (!hex(state)) return null;
  try {
    return env.LOGINS.get(env.LOGINS.idFromString(state));
  } catch {
    return null;
  }
}

async function start(env, { port }) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    return json({ error: "Invalid port." }, 400);
  const id = env.LOGINS.newUniqueId();
  const proof = await env.LOGINS.get(id).begin(port);
  const auth = new URL("https://api.genius.com/oauth/authorize");
  auth.search = new URLSearchParams({
    client_id: env.GENIUS_CLIENT_ID,
    response_type: "code",
    redirect_uri: env.GENIUS_REDIRECT_URI,
    state: id.toString(),
    scope: "",
  });
  return json({ state: id.toString(), proof, authorize: auth.href });
}

async function callback(env, params) {
  const state = params.get("state");
  const login = session(env, state);
  if (!login || params.getAll("state").length !== 1) return expired();
  const code = params.has("error") ? null : params.get("code");
  if (
    code !== null &&
    (!/^[!-~]{1,2048}$/.test(code) || params.getAll("code").length !== 1)
  )
    return expired();
  if (!code && !params.has("error")) return expired();
  const result = await login.accept(code);
  if (!result) return expired();
  const location = `http://127.0.0.1:${result.port}/liner/${state}/${result.receipt}`;
  return new Response(null, {
    status: 303,
    headers: { ...headers, Location: location },
  });
}

async function finish(env, { state, proof, receipt }) {
  const login = session(env, state);
  if (!login || !hex(proof) || !hex(receipt)) return expired();
  const result = await login.take(proof, receipt);
  if (!result) return expired();
  if (!result.code) return json({ error: "Sign-in cancelled." }, 403);
  const upstream = await fetch("https://api.genius.com/oauth/token", {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(10000),
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      code: result.code,
      client_id: env.GENIUS_CLIENT_ID,
      client_secret: env.GENIUS_CLIENT_SECRET,
      redirect_uri: env.GENIUS_REDIRECT_URI,
      response_type: "code",
      grant_type: "authorization_code",
    }),
  });
  if (upstream.status === 429) return json({ error: "Try again later." }, 429);
  if (!upstream.ok) return json({ error: "Genius refused sign-in." }, 502);
  const { access_token: token } = await upstream.json();
  if (typeof token !== "string" || !/^[!-~]{1,2048}$/.test(token))
    return json({ error: "Invalid Genius reply." }, 502);
  return json({ access_token: token });
}

async function post(request, env, action) {
  if (
    request.headers.has("Origin") ||
    request.headers.get("Content-Type")?.split(";")[0] !== "application/json"
  )
    return json({ error: "Native client required." }, 403);
  const length = Number(request.headers.get("Content-Length"));
  if (!(length > 0 && length <= 1024))
    return json({ error: "Invalid request size." }, 413);
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body))
    return json({ error: "Invalid request." }, 400);
  return action(env, body);
}

async function route(request, env) {
  const url = new URL(request.url);
  if (
    !env.GENIUS_CLIENT_ID ||
    !env.GENIUS_CLIENT_SECRET ||
    url.protocol !== "https:" ||
    env.GENIUS_REDIRECT_URI !== url.origin + "/callback"
  )
    return json({ error: "Sign-in unavailable." }, 503);
  if (request.method === "GET" && url.pathname === "/health")
    return json({ ready: true });
  const key = request.headers.get("CF-Connecting-IP") || "local";
  if (!(await env.LOGIN_LIMIT.limit({ key })).success)
    return json({ error: "Try again later." }, 429);
  if (request.method === "GET" && url.pathname === "/callback")
    return callback(env, url.searchParams);
  if (request.method === "POST" && !url.search) {
    if (url.pathname === "/v1/start") return post(request, env, start);
    if (url.pathname === "/v1/finish") return post(request, env, finish);
  }
  return json({ error: "Not found." }, 404);
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch {
      // Do not echo provider responses, callback URLs or exceptions.
      return json(
        { error: "Genius sign-in unavailable. Try again later." },
        503,
      );
    }
  },
};
