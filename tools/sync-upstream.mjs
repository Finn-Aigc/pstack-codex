#!/usr/bin/env node
// Refresh upstream/pstack from a pinned cursor/plugins commit, then rebuild.
// Usage: node tools/sync-upstream.mjs [ref]   (default: the commit in upstream/REV)
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync, cpSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const UPSTREAM = join(ROOT, "upstream");
const REV_FILE = join(UPSTREAM, "REV");
const repo = "cursor/plugins";

const args = process.argv.slice(2);
const build = !args.includes("--no-build");
const ref = args.find((arg) => !arg.startsWith("-")) || (existsSync(REV_FILE) ? readFileSync(REV_FILE, "utf8").trim() : "main");
const scratch = join(tmpdir(), `pstack-upstream-${Date.now()}`);
mkdirSync(scratch, { recursive: true });

const git = (args, cwd = scratch) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

git(["init", "-q"]);
git(["remote", "add", "origin", `https://github.com/${repo}.git`]);
git(["fetch", "-q", "--depth", "1", "origin", ref]);
const sha = git(["rev-parse", "FETCH_HEAD"]);
git(["-c", "core.sparseCheckout=true", "sparse-checkout", "set", "pstack"]);
git(["checkout", "-q", "FETCH_HEAD"]);

const staged = join(scratch, "pstack");
const target = join(UPSTREAM, "pstack");
rmSync(target, { recursive: true, force: true });
mkdirSync(UPSTREAM, { recursive: true });
cpSync(staged, target, { recursive: true, filter: (src) => !src.includes("/node_modules") && !src.endsWith(".DS_Store") });
writeFileSync(REV_FILE, `${sha}\n`);
rmSync(scratch, { recursive: true, force: true });

const version = JSON.parse(readFileSync(join(target, "plugin.json"), "utf8")).version;
console.log(`upstream pstack ${version} @ ${sha.slice(0, 12)}`);
if (build) execFileSync(process.execPath, [join(ROOT, "tools/build.mjs")], { stdio: "inherit" });
