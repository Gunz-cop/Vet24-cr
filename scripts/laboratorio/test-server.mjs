import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { readLabInputs, validateBundle } from "./guard.mjs";

const folder = resolve("dist-laboratorio/server");
const config = JSON.parse(readFileSync(join(folder, "wrangler.json"), "utf8"));
validateBundle(config, readLabInputs("local"), folder);

const runtime = new Miniflare(convertV4MiniflareOptions({
  host: "127.0.0.1",
  port: Number(process.env.VET24_LAB_TEST_PORT ?? 8797),
  cf: false,
  name: config.name,
  compatibilityDate: config.compatibility_date,
  compatibilityFlags: config.compatibility_flags,
  modules: [config.main, ...readdirSync(folder, { recursive: true }).filter(
    (file) => file.endsWith(".mjs") && file !== config.main,
  )].map((file) => ({ type: "ESModule", path: join(folder, file) })),
  modulesRoot: folder,
  bindings: config.vars,
  assets: { ...config.assets, directory: resolve(folder, config.assets.directory), routerConfig: { has_user_worker: true } },
  d1Databases: Object.fromEntries(config.d1_databases.map((db) => [db.binding, db.database_id])),
  resourcePersistencePath: resolve(".wrangler-laboratorio/v3"),
  kvNamespaces: Object.fromEntries(config.kv_namespaces.map((kv) => [kv.binding, kv.id])),
  outboundService: async () => new Response(null, { status: 503 }),
}));

try {
  await runtime.ready;
  await new Promise((done) => {
    process.once("SIGTERM", done);
    process.once("SIGINT", done);
  });
} finally {
  await runtime.dispose();
}
