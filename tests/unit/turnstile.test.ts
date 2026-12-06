import assert from "node:assert/strict";
import test from "node:test";
import { TURNSTILE_VERIFY_URL, verifyTurnstile } from "../../src/lib/turnstile.ts";

type Call = { url: string; init?: RequestInit };

function fakeFetch(respond: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  const impl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return respond();
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

test("token ausente, vacío o no string → missing-token sin llamar a la red", async () => {
  for (const token of [undefined, null, "", "   ", 123, {}]) {
    const { impl, calls } = fakeFetch(() => json({ success: true }));
    const r = await verifyTurnstile({ token, secret: "s", fetchImpl: impl });
    assert.deepEqual(r, { ok: false, reason: "missing-token" });
    assert.equal(calls.length, 0);
  }
});

test("success:true → ok, con POST a siteverify con secret y response", async () => {
  const { impl, calls } = fakeFetch(() => json({ success: true, hostname: "vet24cr.com" }));
  const r = await verifyTurnstile({ token: "tok", secret: "sec", fetchImpl: impl });
  assert.deepEqual(r, { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, TURNSTILE_VERIFY_URL);
  assert.equal(calls[0].init?.method, "POST");
  const body = calls[0].init?.body as FormData;
  assert.equal(body.get("secret"), "sec");
  assert.equal(body.get("response"), "tok");
  assert.equal(body.has("remoteip"), false);
});

test("success:false → rejected", async () => {
  const { impl } = fakeFetch(() => json({ success: false, "error-codes": ["invalid-input-response"] }));
  assert.deepEqual(await verifyTurnstile({ token: "t", secret: "s", fetchImpl: impl }), { ok: false, reason: "rejected" });
});

test("error de red → unavailable", async () => {
  const { impl } = fakeFetch(() => { throw new TypeError("fetch failed"); });
  assert.deepEqual(await verifyTurnstile({ token: "t", secret: "s", fetchImpl: impl }), { ok: false, reason: "unavailable" });
});

test("respuesta no JSON → unavailable", async () => {
  const { impl } = fakeFetch(() => new Response("<html>no</html>", { status: 200 }));
  assert.deepEqual(await verifyTurnstile({ token: "t", secret: "s", fetchImpl: impl }), { ok: false, reason: "unavailable" });
});

test("JSON que no es un objeto → unavailable", async () => {
  const { impl } = fakeFetch(() => json(null));
  assert.deepEqual(await verifyTurnstile({ token: "t", secret: "s", fetchImpl: impl }), { ok: false, reason: "unavailable" });
});

test("estado 500 → unavailable", async () => {
  const { impl } = fakeFetch(() => json({ success: true }, 500));
  assert.deepEqual(await verifyTurnstile({ token: "t", secret: "s", fetchImpl: impl }), { ok: false, reason: "unavailable" });
});

test("hostname que no coincide → rejected", async () => {
  for (const hostname of ["evil.example", "vet24cr.com.evil.example", "www.vet24cr.com", "localhost"]) {
    const { impl } = fakeFetch(() => json({ success: true, hostname }));
    assert.deepEqual(await verifyTurnstile({ token: "t", secret: "s", fetchImpl: impl }), { ok: false, reason: "rejected" }, hostname);
  }
});

test("hostname vet24cr.com → ok; localhost y example.com solo con allowDevHostnames", async () => {
  const a = fakeFetch(() => json({ success: true, hostname: "vet24cr.com" }));
  assert.deepEqual(await verifyTurnstile({ token: "t", secret: "s", fetchImpl: a.impl }), { ok: true });
  for (const hostname of ["localhost", "example.com"]) {
    const b = fakeFetch(() => json({ success: true, hostname }));
    assert.deepEqual(await verifyTurnstile({ token: "t", secret: "s", fetchImpl: b.impl, allowDevHostnames: true }), { ok: true }, hostname);
    const c = fakeFetch(() => json({ success: true, hostname }));
    assert.deepEqual(await verifyTurnstile({ token: "t", secret: "s", fetchImpl: c.impl }), { ok: false, reason: "rejected" }, hostname);
  }
});

test("remoteip se envía cuando se conoce", async () => {
  const { impl, calls } = fakeFetch(() => json({ success: true, hostname: "vet24cr.com" }));
  await verifyTurnstile({ token: "t", secret: "s", remoteIp: "203.0.113.7", fetchImpl: impl });
  assert.equal((calls[0].init?.body as FormData).get("remoteip"), "203.0.113.7");
});

test("success:true sin hostname, con null, vacío o no cadena → rejected (también con allowDevHostnames)", async () => {
  const bodies: unknown[] = [
    { success: true },
    { success: true, hostname: null },
    { success: true, hostname: "" },
    { success: true, hostname: 123 },
    { success: true, hostname: ["vet24cr.com"] },
  ];
  for (const body of bodies) {
    for (const allowDevHostnames of [false, true]) {
      const { impl } = fakeFetch(() => json(body));
      assert.deepEqual(
        await verifyTurnstile({ token: "t", secret: "s", fetchImpl: impl, allowDevHostnames }),
        { ok: false, reason: "rejected" },
        JSON.stringify(body),
      );
    }
  }
});

test("siteverify se llama con un signal de aborto", async () => {
  const { impl, calls } = fakeFetch(() => json({ success: true, hostname: "vet24cr.com" }));
  await verifyTurnstile({ token: "t", secret: "s", fetchImpl: impl });
  assert.ok(calls[0].init?.signal instanceof AbortSignal);
  assert.equal(calls[0].init?.signal?.aborted, false);
});

test("TimeoutError o AbortError del fetch → unavailable", async () => {
  for (const name of ["TimeoutError", "AbortError"]) {
    const { impl } = fakeFetch(() => { throw new DOMException("agotado", name); });
    assert.deepEqual(await verifyTurnstile({ token: "t", secret: "s", fetchImpl: impl }), { ok: false, reason: "unavailable" }, name);
  }
});

test("siteverify no sigue redirecciones", async () => {
  const { impl } = fakeFetch(() => new Response(null, { status: 302, headers: { Location: "https://unexpected.example.org/" } }));
  assert.deepEqual(await verifyTurnstile({ token: "t", secret: "s", fetchImpl: impl }), { ok: false, reason: "unavailable" });
});
test("siteverify cancela petición pendiente al vencer los cinco segundos", async (ctx) => {
  ctx.mock.timers.enable({apis:["setTimeout"]});
  try {
    let signal: AbortSignal | null | undefined;
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      signal=init?.signal;
      return new Promise<Response>((_resolve,reject)=>signal?.addEventListener("abort",()=>reject(new Error("aborted")),{once:true}));
    }) as unknown as typeof fetch;
    const pending=verifyTurnstile({token:"t",secret:"s",fetchImpl});
    ctx.mock.timers.tick(4999);
    assert.equal(signal?.aborted,false);
    ctx.mock.timers.tick(1);
    assert.deepEqual(await pending,{ok:false,reason:"unavailable"});
    assert.equal(signal?.aborted,true);
  } finally { ctx.mock.timers.reset(); }
});
test("siteverify no sigue redirecciones: se pide redirect manual y un 3xx falla cerrado", async () => {
  const { impl, calls } = fakeFetch(() => json({ success: true, hostname: "vet24cr.com" }));
  await verifyTurnstile({ token: "t", secret: "s", fetchImpl: impl });
  assert.equal(calls[0].init?.redirect, "manual");
  const redirected = fakeFetch(() => new Response(null, { status: 307, headers: { Location: "https://evil.example/" } }));
  assert.deepEqual(await verifyTurnstile({ token: "t", secret: "s", fetchImpl: redirected.impl }), { ok: false, reason: "unavailable" });
});
