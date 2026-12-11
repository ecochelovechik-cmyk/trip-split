// Выкладка воркера trip-split на Cloudflare одной командой (с 12.12.2026).
//
//   node dev/build-worker.mjs           — собрать worker/bundle.js
//   node dev/deploy-worker.mjs --check  — только прочитать настройки, ничего не менять
//   node dev/deploy-worker.mjs          — залить worker/bundle.js
//
// Токен — ТОЛЬКО из переменной окружения CLOUDFLARE_API_TOKEN (права: Workers Scripts → Edit).
// Токен никогда не печатается и не пишется в файлы.
// Привязки (база D1 `DB`, обычные переменные) берутся из текущих настроек воркера и отправляются
// заново; секреты (BOT_TOKEN, TG_WEBHOOK_SECRET) сохраняются через keep_bindings — их значения
// Cloudflare не отдаёт и не теряет. Расписание (вечерняя сводка, cron) заливкой кода не меняется.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const SCRIPT = "trip-split";
const API = "https://api.cloudflare.com/client/v4";
const token = process.env.CLOUDFLARE_API_TOKEN;
if (!token) { console.error("Нет CLOUDFLARE_API_TOKEN в окружении"); process.exit(1); }
const H = { Authorization: "Bearer " + token, "User-Agent": "trip-split-deploy" };
const checkOnly = process.argv.includes("--check");

async function cf(path, opts = {}) {
  const r = await fetch(API + path, { ...opts, headers: { ...H, ...(opts.headers || {}) } });
  let j; try { j = await r.json(); } catch { j = { success: false, errors: [{ message: "не JSON, HTTP " + r.status }] }; }
  if (!j.success) throw new Error(path + " → HTTP " + r.status + ": " + JSON.stringify(j.errors));
  return j.result;
}

let accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!accountId) {
  const accs = await cf("/accounts");
  if (accs.length !== 1) throw new Error("аккаунтов: " + accs.length + " — задайте CLOUDFLARE_ACCOUNT_ID");
  accountId = accs[0].id;
}
const base = `/accounts/${accountId}/workers/scripts/${SCRIPT}`;
const settings = await cf(base + "/settings");
const SECRET_TYPES = ["secret_text", "secret_key"];
const bindings = (settings.bindings || []).filter((b) => !SECRET_TYPES.includes(b.type));
console.log("воркер:", SCRIPT);
console.log("compatibility_date:", settings.compatibility_date, "flags:", JSON.stringify(settings.compatibility_flags || []));
console.log("привязки:", (settings.bindings || []).map((b) => b.name + ":" + b.type).join(", "));

const health = async () => {
  const r = await fetch("https://trip-split.ecochelovechik.workers.dev/api/health", { headers: { "User-Agent": "Mozilla/5.0" } });
  return r.json();
};
console.log("health до:", JSON.stringify(await health()));
if (checkOnly) process.exit(0);

const here = dirname(fileURLToPath(import.meta.url));
const code = readFileSync(join(here, "..", "worker", "bundle.js"), "utf8");
const metadata = {
  main_module: "bundle.js",
  compatibility_date: settings.compatibility_date,
  compatibility_flags: settings.compatibility_flags || [],
  bindings,
  keep_bindings: SECRET_TYPES,
};
// логи (Observability) включены в дашборде — без этого поля заливка их бы сбросила
if (settings.observability) metadata.observability = settings.observability;
if (settings.logpush !== undefined) metadata.logpush = settings.logpush;
if (settings.tail_consumers && settings.tail_consumers.length) metadata.tail_consumers = settings.tail_consumers;
if (settings.placement && Object.keys(settings.placement).length) metadata.placement = settings.placement;
const form = new FormData();
form.append("metadata", new Blob([JSON.stringify(metadata)], { type: "application/json" }));
form.append("bundle.js", new Blob([code], { type: "application/javascript+module" }), "bundle.js");
const res = await cf(base, { method: "PUT", body: form });
console.log("залито, etag:", res.etag || res.id || "?");

const after = await cf(base + "/settings");
console.log("привязки после:", (after.bindings || []).map((b) => b.name + ":" + b.type).join(", "));
await new Promise((r) => setTimeout(r, 3000));
console.log("health после:", JSON.stringify(await health()));
