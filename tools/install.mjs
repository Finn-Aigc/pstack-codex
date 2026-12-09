#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CODEX_HOME = process.env.CODEX_HOME || join(homedir(), ".codex");
const AGENTS = join(CODEX_HOME, "agents");
const PLUGIN = join(ROOT, "plugins/pstack");
const MARKETPLACE = "pstack-codex";

if (!existsSync(join(PLUGIN, "plugin.json"))) {
  console.error("plugins/pstack is missing. Run `node tools/build.mjs` first.");
  process.exit(1);
}

// Custom agents hold a placeholder instead of a path, because the checkout path differs per user.
mkdirSync(AGENTS, { recursive: true });
const generated = join(ROOT, "agents");
for (const name of readdirSync(generated).filter((f) => f.endsWith(".toml"))) {
  const target = join(AGENTS, name);
  const body = readFileSync(join(generated, name), "utf8").split("$PSTACK_ROOT").join(PLUGIN);
  writeFileSync(target, body);
  console.log(`agent  ${target}`);
}

// Register the checkout as a marketplace and install the plugin, both idempotent.
const codex = (args) => {
  try {
    return { ok: true, out: execFileSync("codex", args, { stdio: "pipe", encoding: "utf8" }) };
  } catch (error) {
    return { ok: false, out: `${error.stdout ?? ""}${error.stderr ?? ""}`.trim() || String(error) };
  }
};

const add = codex(["plugin", "marketplace", "add", ROOT]);
if (!add.ok) {
  if (!/already added from a different source/i.test(add.out)) {
    throw new Error(`codex plugin marketplace add failed:\n${add.out}`);
  }
  // A previous checkout moved. Drop the stale entry, then register this one.
  codex(["plugin", "marketplace", "remove", MARKETPLACE]);
  const retry = codex(["plugin", "marketplace", "add", ROOT]);
  if (!retry.ok) throw new Error(`codex plugin marketplace add failed:\n${retry.out}`);
}

const plugin = codex(["plugin", "add", `pstack@${MARKETPLACE}`]);
if (!plugin.ok) throw new Error(`codex plugin add failed:\n${plugin.out}`);

writeFileSync(
  join(ROOT, ".installed"),
  `installed ${new Date().toISOString()}\nplugin: ${PLUGIN}\nagents: ${AGENTS}\n`,
);
console.log(`plugin pstack@${MARKETPLACE} installed from ${ROOT}`);
console.log("start a new Codex chat; skills load as pstack:<name>");
