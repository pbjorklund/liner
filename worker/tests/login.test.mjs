import test from "node:test";
import assert from "node:assert/strict";
import { Miniflare, Response, convertV4MiniflareOptions } from "miniflare";

const origin = "https://login.example.test";
const bindings = {
  GENIUS_CLIENT_ID: "fixture-id",
  GENIUS_CLIENT_SECRET: "fixture-only",
  GENIUS_REDIRECT_URI: origin + "/callback",
};

function service(t, limit = 100, configuration = bindings) {
  const calls = [];
  const app = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: "liner-genius",
          modules: true,
          scriptPath: "src/index.mjs",
          compatibilityDate: "2026-12-01",
          bindings: configuration,
          durableObjects: { LOGINS: { className: "Login", useSQLite: true } },
          ratelimits: {
            LOGIN_LIMIT: {
              namespace_id: "6381",
              simple: { limit, period: 60 },
            },
          },
          outboundService: async (request) => {
            const body = await request.json();
            calls.push({ url: request.url, method: request.method, body });
            if (body.code === "redirect")
              return Response.redirect("https://other.example.test/", 307);
            if (body.code === "slow")
              return new Response("upstream-only", { status: 429 });
            if (body.code === "invalid")
              return new Response("upstream-only", { status: 401 });
            return Response.json({
              access_token: "synthetic-user",
              more: "upstream-only",
            });
          },
        },
      ],
    }),
  );
  t.after(() => app.dispose());
  const send = (path, options = {}) =>
    app.dispatchFetch(origin + path, { redirect: "manual", ...options });
  const post = (path, data) =>
    send(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
  async function begin() {
    const r = await post("/v1/start", { port: 41762 });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("Cache-Control"), "no-store");
    return r.json();
  }
  async function callback(flow, code) {
    const url =
      "/callback?state=" +
      flow.state +
      "&" +
      (code ? "code=" + code : "error=access_denied");
    const response = await send(url);
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("referrer-policy"), "no-referrer");
    const address = new URL(response.headers.get("location"));
    assert.equal(address.origin, "http://127.0.0.1:41762");
    assert.equal(address.search, "");
    const receipt = address.pathname.split("/").at(-1);
    assert.match(receipt, /^[a-f0-9]{64}$/);
    assert.equal(address.pathname, `/liner/${flow.state}/${receipt}`);
    assert.ok(!address.href.includes(flow.proof));
    return { state: flow.state, proof: flow.proof, receipt };
  }
  return {
    calls,
    send,
    post,
    begin,
    callback,
    finish: (body) => post("/v1/finish", body),
  };
}

test("the app and the returning system browser must complete the same one-use login", async (t) => {
  const { calls, begin, callback, finish, send } = service(t);
  const flow = await begin();
  const auth = new URL(flow.authorize);
  assert.equal(
    auth.origin + auth.pathname,
    "https://api.genius.com/oauth/authorize",
  );
  assert.equal(auth.searchParams.get("state"), flow.state);
  assert.equal(
    auth.searchParams.get("redirect_uri"),
    bindings.GENIUS_REDIRECT_URI,
  );
  assert.equal(auth.searchParams.get("response_type"), "code");
  assert.equal(auth.searchParams.get("scope"), "");
  assert.ok(!auth.href.includes(flow.proof));
  assert.ok(!JSON.stringify(flow).includes(bindings.GENIUS_CLIENT_SECRET));
  const ticket = await callback(flow, "first");
  assert.equal(
    (await send("/callback?state=" + flow.state + "&code=second")).status,
    410,
  );
  for (const field of ["proof", "receipt", "state"]) {
    const wrong = { ...ticket, [field]: "0".repeat(64) };
    assert.equal((await finish(wrong)).status, 410);
  }
  assert.equal(calls.length, 0);
  const responses = await Promise.all([finish(ticket), finish(ticket)]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 410]);
  assert.deepEqual(await responses.find((r) => r.ok).json(), {
    access_token: "synthetic-user",
  });
  assert.deepEqual(calls, [
    {
      url: "https://api.genius.com/oauth/token",
      method: "POST",
      body: {
        code: "first",
        client_id: bindings.GENIUS_CLIENT_ID,
        client_secret: bindings.GENIUS_CLIENT_SECRET,
        redirect_uri: bindings.GENIUS_REDIRECT_URI,
        grant_type: "authorization_code",
        response_type: "code",
      },
    },
  ]);
});

test("refusal and upstream failures do not reveal provider data or allow retries with the old code", async (t) => {
  const { calls, begin, callback, finish } = service(t);
  for (const [code, status] of [
    [null, 403],
    ["invalid", 502],
    ["redirect", 502],
    ["slow", 429],
  ]) {
    const ticket = await callback(await begin(), code);
    const result = await finish(ticket);
    assert.equal(result.status, status);
    assert.doesNotMatch(await result.text(), /upstream-only|fixture-only/);
    assert.equal((await finish(ticket)).status, 410);
  }
  assert.equal(calls.length, 3);
});

test("the Worker is not a general Genius proxy or an open redirect", async (t) => {
  const { calls, send, post } = service(t);
  assert.equal((await send("/health")).status, 200);
  for (const path of [
    "/v1/start",
    "/v1/finish",
    "/search?q=foo",
    "/account",
    "/songs/1",
    "/referents",
    "/oauth/token",
  ])
    assert.equal((await send(path)).status, 404);
  assert.equal((await send("/callback?state=bad&code=bad")).status, 410);
  for (const port of [80, 65536, "8000/other", null])
    assert.equal((await post("/v1/start", { port })).status, 400);
  assert.equal(
    (
      await send("/v1/start", {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: '{"port":3333}',
      })
    ).status,
    403,
  );
  assert.equal(
    (await post("/v1/start", { port: 4242, padding: "X".repeat(4096) })).status,
    413,
  );
  assert.equal(calls.length, 0);
});

test("missing credentials and wrong redirect origins fail closed", async (t) => {
  for (const settings of [
    { ...bindings, GENIUS_CLIENT_SECRET: "" },
    { ...bindings, GENIUS_REDIRECT_URI: "https://other.example.test/callback" },
  ]) {
    const { calls, send, post } = service(t, 10, settings);
    assert.equal((await send("/health")).status, 503);
    assert.equal((await post("/v1/start", { port: 41762 })).status, 503);
    assert.equal(calls.length, 0);
  }
});

test("throttled requests stop before creating a new login", async (t) => {
  const { begin, post } = service(t, 1);
  await begin();
  assert.equal((await post("/v1/start", { port: 3030 })).status, 429);
});
