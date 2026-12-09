#!/usr/bin/env node
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, posix, relative } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

// Repo root is the marketplace. `dist/` is generated, `upstream/` is a pinned copy of cursor/plugins' pstack.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "upstream/pstack");
if (!existsSync(join(SRC, "plugin.json"))) {
  console.error("upstream/pstack is missing. Fetch the pinned snapshot first:\n  node tools/sync-upstream.mjs --no-build");
  process.exit(1);
}
const MARKET = ROOT;
const OUT = join(MARKET, "plugins/pstack");
const VERSION = JSON.parse(readFileSync(join(SRC, "plugin.json"), "utf8")).version;
const ADAPTER = "docs/harness/codex.md";
const ADAPTER_SRC = join(ROOT, "tools/adapter/codex.md");
const LINK = /\]\(([^)\s]+)\)/g;
const GITHUB = "https://github.com/cursor/plugins";

const NAMES = /`Task`|Task (tool|subagent|call)|subagent_type|AskQuestion|todolist|generalPurpose|poteto-agent|comment-sicko|readonly|run_in_background|cloud_base_branch|`resume`|\.cursor|\.mdc|claude-[a-z]+-\d|gemini-\d|fable/i;

const LINE =
  "In Codex, read [the Codex adapter](../../docs/harness/codex.md) once per session before you follow this skill. " +
  "It maps the Cursor names in pstack skills to Codex, and its tables win wherever the two disagree.";

function rewrite(path, pairs) {
  const entry = files.get(path);
  if (!entry) throw new Error(`missing file for rewrite: ${path}`);
  let text = entry.toString("utf8");
  for (const [from, to] of pairs) {
    if (!text.includes(from)) throw new Error(`anchor not found in ${path}: ${from.slice(0, 60)}`);
    text = text.split(from).join(to);
  }
  files.set(path, Buffer.from(text));
}

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    if (name === ".DS_Store" || name === "node_modules") return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const skills = readdirSync(join(SRC, "skills")).filter((n) => existsSync(join(SRC, "skills", n, "SKILL.md")));

const copies = [
  ...walk(join(SRC, "skills")),
  ...walk(join(SRC, "agents")),
  ...walk(join(SRC, "docs/guide")),
  join(SRC, "README.md"),
  join(SRC, "LICENSE"),
];
const files = new Map(
  copies.filter((p) => existsSync(p)).map((p) => [relative(SRC, p), readFileSync(p)]),
);
files.set("plugin.json", readFileSync(join(SRC, "plugin.json")));
files.set(".claude-plugin/plugin.json", readFileSync(join(SRC, "plugin.json")));
files.set(ADAPTER, readFileSync(ADAPTER_SRC));

const OVERRIDES = join(ROOT, "tools/overrides");
if (existsSync(OVERRIDES)) {
  for (const path of walk(OVERRIDES)) files.set(relative(OVERRIDES, path), readFileSync(path));
}

for (const skill of skills) {
  const path = `skills/${skill}/SKILL.md`;
  const entry = files.get(path);
  const text = entry.toString("utf8");
  if (!NAMES.test(text) || !/^# /m.test(text)) continue;
  files.set(path, Buffer.from(text.replace(/^(# .*)\n+/m, `$1\n\n${LINE}\n\n`)));
}

function resolve(from, href) {
  const target = href.replace(/[#?].*/, "");
  if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target)) return undefined;
  const p = posix.join(posix.dirname(from), target).replace(/\/$/, "");
  return existsSync(join(SRC, p)) ? p : undefined;
}
const has = (p) => files.has(p) || [...files.keys()].some((k) => k.startsWith(`${p}/`));

for (const [path, entry] of files) {
  if (!path.endsWith(".md")) continue;
  const text = entry.toString("utf8").replace(LINK, (link, href) => {
    const target = resolve(path, href);
    if (!target || target.split("/")[0] === ".." || has(target)) return link;
    const kind = statSync(join(SRC, target)).isDirectory() ? "tree" : "blob";
    return `](${GITHUB}/${kind}/main/pstack/${target}${href.slice(href.search(/[#?]|$/))})`;
  });
  files.set(path, Buffer.from(text));
}

// Cursor tool fields and slugs that Codex rejects, reworded in place. The adapter file wins on conflicts,
// but a surviving fake slug or `Task` field would still be passed by a literal-minded agent.
const PATHS = [
  ["~/.cursor/skills/", "~/.agents/skills/"],
  [".cursor/skills/", ".agents/skills/"],
  ["~/.cursor/rules/pstack-models.mdc", "~/.codex/agents/ plus [agents] in ~/.codex/config.toml"],
  ["`.cursor/rules/**`", "`AGENTS.md`"],
  ["`.cursor/rules/**", "`AGENTS.md`"],
  [".cursor/rules/**", "AGENTS.md"],
  [".cursor/rules/*.mdc", "AGENTS.md"],
  ["`.cursor/worktrees/myrepo/x`", "`~/.codex/worktrees/myrepo/x`"],
  [
    ", `~/Library/Application Support/Cursor` (`state.vscdb.backup`, and `snapshots/roots/<root>` where a `<root>` named for a folder you opened as a workspace balloons)",
    "",
  ],
  ["~/.cursor/rules/", "~/.codex/agents/"],
  [".cursor/rules/", "~/.codex/agents/"],
  ["~/.cursor/plugins/", "~/.codex/plugins/"],
  [".cursor-plugin/plugin.json", ".codex-plugin/plugin.json"],
  ["`~/.cursor/projects/<slug>/agent-transcripts/`", "`~/.codex/sessions/`"],
  ["~/.cursor/projects/<slug>/agent-transcripts/", "~/.codex/sessions/"],
  [
    "under the active workspace's `sessions/` directory (the system prompt names the path",
    "under `~/.codex/sessions/`, or the rollout path the system prompt names",
  ],
  [
    "under the active workspace's `sessions/` directory (the system prompt names this path)",
    "under `~/.codex/sessions/`, or the rollout path the system prompt names",
  ],
  [
    "the workspace's `sessions/` directory. Use only that path.",
    "`~/.codex/sessions/`, or the rollout path the system prompt names. Use only that path.",
  ],
  [
    "Don't glob across `~/.cursor/projects/*/`. That crosses workspace boundaries and reads private chats from unrelated projects.",
    "Don't glob across `~/.codex/sessions/*/`. That crosses workspace boundaries and reads private chats from unrelated projects.",
  ],
  [
    "Don't glob across `~/.cursor/projects/*/`. That reads unrelated private chats.",
    "Don't glob across `~/.codex/sessions/*/`. That reads unrelated private chats.",
  ],
  [
    "Do not glob across `~/.cursor/projects/*/`. That crosses workspace boundaries and reads private chats from unrelated projects.",
    "Do not glob across `~/.codex/sessions/*/`. That crosses workspace boundaries and reads private chats from unrelated projects.",
  ],
  [
    "Do not glob across `~/.cursor/projects/*/`, that crosses workspace boundaries and reads private chats from unrelated projects",
    "Do not glob across `~/.codex/sessions/*/`, that crosses workspace boundaries and reads private chats from unrelated projects",
  ],
];

const FIELDS = [
  ["`subagent_type: generalPurpose`", "`spawn_agent` with no `agent_type`"],
  ["`subagent_type: \"poteto-agent\"`", "`agent_type: \"poteto-agent\"`"],
  ["`subagent_type: \"comment-sicko\"`", "`agent_type: \"comment-sicko\"`"],
  ["`run_in_background: true`, ", ""],
  ["with `run_in_background: true`, ", "with "],
  ["`run_in_background: true`, ", ""],
  ["`run_in_background: true`", "`spawn_agent`"],
  ["`environment: \"cloud\"`, ", ""],
  ["`environment: \"local\"`", "the shared workspace"],
  ["`cloud_base_branch`", "the branch to check out"],
  ["`readonly: true`", "a no-edit brief"],
  ["`readonly: false`", "an edit brief"],
  ["The `Task` tool matches `Agent`. ", ""],
  ["`Task` tool rejects a slug", "spawn rejects the agent"],
  ["the `Task` tool rejects a slug", "the spawn rejects the agent"],
  ["`Task` subagent", "subagent"],
  ["`Task` call", "`spawn_agent` call"],
  ["`Task` spawn", "`spawn_agent` call"],
  ["Spawn `Task` with", "Spawn with"],
  ["spawn `Task` with", "spawn with"],
  ["`Task`", "`spawn_agent`"],
];

const SLUGS = [
  ["`claude-opus-5-5-xhigh-fast`", "the agent file's model"],
  ["`claude-opus-5-5-high-fast`", "the agent file's model"],
  ["`claude-fable-5-2-high`", "the agent file's model"],
  ["`gemini-4-neon-xhigh`", "the agent file's model"],
  ["`claude-opus-5-5-xhigh-fast`, ", ""],
  ["`claude-fable-5-2-high`, `claude-opus-5-5-high-fast`, and `gemini-4-neon-xhigh`", "the agents the role names"],
  ["`claude-opus-5-5-high-fast`, `gemini-4-neon-xhigh`", "the agents the role names"],
];

for (const path of [...files.keys()].filter((p) => p.endsWith(".md"))) {
  const step = (text, pairs) => pairs.reduce((t, [from, to]) => t.split(from).join(to), text);
  const next = step(step(step(files.get(path).toString("utf8"), PATHS), FIELDS), SLUGS);
  files.set(path, Buffer.from(next));
}

// Whole-paragraph replacements where Field/Slug rewriting leaves broken sentences.
function replaceParagraph(path, startsWith, body) {
  const text = files.get(path).toString("utf8");
  const lines = text.split("\n");
  const at = lines.findIndex((line) => line.startsWith(startsWith));
  if (at < 0) throw new Error(`paragraph not found in ${path}: ${startsWith}`);
  lines.splice(at, 1, ...body.split("\n"));
  files.set(path, Buffer.from(lines.join("\n")));
}

replaceParagraph(
  "skills/arena/SKILL.md",
  "3. Pick the runners",
  [
    "3. Pick the runners. Codex sets the model in `~/.codex/agents/<agent>.toml`, never per spawn, so each seat is the agent file it names.",
    "The `arena runners` row in `[agents]` defaults only matters for `default_subagent_model`.",
    "Use the agent files that exist and each seat runs on the model pinned there. When there is only one model, run N seats on it anyway, and say",
    "once in the reply that the panel shared a model and the cross-vendor check could not run. Spawn three seats, drain, then spawn the rest,",
    "because Codex allows four active agents including the parent. Pick each subagent's reasoning level per the Subagents section of the",
    "**poteto-mode** skill.",
  ].join("\n"),
);

replaceParagraph(
  "skills/arena/SKILL.md",
  "After all Phase B candidates complete",
  [
    "After all Phase B candidates complete, spawn one judge with a no-edit brief. Pick the `arena cross-judge pool` agent, or the same model as the",
    "candidates when only one is available, and say that the vendor check did not run. While you read in Phase D, the judge scores each candidate,",
    "by path label, on each rubric criterion and recommends a base.",
  ].join("\n"),
);

replaceParagraph(
  "skills/swarm/SKILL.md",
  "3. Pick the worker model",
  [
    "3. Pick the worker agent. Codex takes the model from the agent file, so name the `agent_type` each worker runs, or omit it for the default agent.",
    "Every worker inherits the same model. When the run needs two arms, give the arms different briefs, not different models, and say so.",
    "Pick each subagent's reasoning level for the job, per the Subagents section of the **poteto-mode** skill.",
  ].join("\n"),
);

replaceParagraph(
  "skills/swarm/SKILL.md",
  "Spawn all N workers",
  [
    "Spawn the workers in batches of three, draining each batch before the next, because Codex allows four active agents including the parent.",
    "Each worker shares the parent workspace, so give every worker that writes its own `git worktree` path in the brief. When a worker must start",
    "from a non-default pushed branch, tell it to check out that branch first.",
  ].join("\n"),
);

replaceParagraph(
  "skills/swarm/SKILL.md",
  "When a worker must start from a non-default pushed branch",
  "",
);

replaceParagraph(
  "skills/how/SKILL.md",
  "Spawn one Task subagent",
  "Spawn one subagent that explores and explains in one pass. The brief says do not edit files, because Codex sets read-only on the parent session, not per spawn. Give it the user's question and this brief:",
);

replaceParagraph(
  "skills/interrogate/SKILL.md",
  "Run Phase A steps 3 and 4",
  [
    "Run Phase A steps 3 and 4 and Phase B of the **arena** skill, with four changes. Use the `interrogate reviewers` agent files in place of",
    "`arena runners`. Give each adversary its own `git worktree` and copy the scope's uncommitted changes into it. Converge the reviewers on the",
    "default agent when only one model is available, and say the vendor checks did not run. In place of the arena task and rationale, give each",
    "adversary the scope, the intent, and this brief:",
  ].join("\n"),
);

// poteto-help is a help page, so its Cursor install and mode guidance has to describe Codex instead.
replaceParagraph(
  "skills/poteto-help/SKILL.md",
  "pstack is built for Cursor, and it also installs in Claude Code",
  [
    "pstack is built for Cursor. This copy is generated for Codex by `~/.codex/pstack-codex/build.mjs` and installed as a local marketplace, so the",
    "skills load as `pstack:<name>` and the two custom agents live in `~/.codex/agents/`. Codex has no per-role model on spawn, so the agent files",
    "pin the model, and a step that needs a Cursor-only feature, such as Bugbot or Automations, is skipped with a one-line note.",
  ].join("\n"),
);

replaceParagraph(
  "skills/poteto-help/SKILL.md",
  "Other tools can read the skills",
  [
    "Codex reads the same skills, because they use the Agent Skills format. Two things differ from Cursor. There is no Custom Mode, so `/poteto-mode`",
    "attaches to the message it is typed in. And a subagent runs on the model pinned in its `~/.codex/agents/` file rather than a per-spawn model.",
  ].join("\n"),
);

replaceParagraph(
  "skills/poteto-help/SKILL.md",
  "Whether `/poteto-mode` stays on depends on how the user starts it:",
  [
    "In Codex, `/poteto-mode` attaches to one message and fades as the chat moves on. There is no Custom Mode, so start each new task by naming",
    "`/poteto-mode` again, or ask for it in plain words such as \"work in poteto mode\". `/poteto-mode` already uses `poteto-agent` for the",
    "subagents its playbook steps spawn. To get the same style from a subagent of your own, spawn it with `agent_type: \"poteto-agent\"`.",
  ].join("\n"),
);

{
  const path = "skills/poteto-help/SKILL.md";
  const text = files.get(path).toString("utf8");
  const start = text.indexOf("\n- Enter on `/poteto-mode` attaches");
  const end = text.indexOf("## Pick a skill");
  if (start < 0 || end < start) throw new Error("poteto-help mode block moved");
  files.set(
    path,
    Buffer.from(text.slice(0, start) + "\n\n" + text.slice(end)),
  );
}

rewrite("skills/poteto-help/SKILL.md", [
  [
    "| The mode stopped applying after a few turns | It was started with Enter. Start it as a Custom Mode, or start each task with `/poteto-mode`. |",
    "| The mode stopped applying after a few turns | Codex has no Custom Mode. Name `/poteto-mode` again at the start of each task. |",
  ],
  [
    "| A new model choice had no effect | The rule from `/setup-pstack` applies to new chats. Start one. |",
    "| A new model choice had no effect | Agent files load at session start. Start a new chat, then confirm the model with `codex debug models`. |",
  ],
  [
    "| Parallel agents overwrote each other | Give each agent its own worktree, or run them as cloud agents, which each get their own machine. |",
    "| Parallel agents overwrote each other | Give each agent its own `git worktree` path in the brief. Codex subagents share the parent workspace. |",
  ],
]);

// Rewrite install instructions in README/poteto-help to the Codex flow.
const subagentsStart = "**Defaults for every";
const subagentsEnd = "You own every subagent's work.";
const potetoPath = "skills/poteto-mode/SKILL.md";
const poteto = files.get(potetoPath).toString("utf8");
const startAt = poteto.indexOf(subagentsStart);
const endAt = poteto.indexOf(subagentsEnd);
if (startAt < 0 || endAt < 0 || endAt < startAt) {
  throw new Error("poteto-mode Subagents model block moved; update the anchors in build.mjs");
}
const codexSubagents = [
  "**How to spawn in Codex.** Call `spawn_agent` with `agent_type`, `task_name`, and `message`.",
  "There is no `Task` tool, no `run_in_background`, no `readonly`, no `environment`, and no per-spawn `model`.",
  "Every field you would have passed as a Cursor Task option belongs in the `message` instead, and the agent file pins the model.",
  "",
  "**Model per role.** Codex takes the model from `~/.codex/agents/<agent>.toml`, so a skill never passes a slug.",
  "Set shared defaults under `[agents]` in `~/.codex/config.toml`: `default_subagent_model`,",
  "`default_subagent_reasoning_effort`, and `max_concurrent_threads_per_session`.",
  "No Cursor slug such as `claude-opus-5-5-xhigh-fast`, `claude-fable-5-2-high`, or `gemini-4-neon-xhigh` resolves here,",
  "and passing one fails the spawn. Raise or lower effort with the agent file or the `[agents]` default, not per call.",
  "",
  "**Concurrency.** Codex allows four active agents including the parent. Fan out in batches of three, drain, then spawn the next batch.",
  "",
  "**No vendor diversity.** Panel and cross-vendor checks in `arena`, `interrogate`, and `show-me-your-work` have one model to draw on.",
  "Run the seats anyway when the work benefits from independent attempts, and say once that the seats shared a model. Never invent a second vendor.",
  "",
  "",
].join("\n");
files.set(potetoPath, Buffer.from(poteto.slice(0, startAt) + codexSubagents + poteto.slice(endAt)));

const INSTALL_NOTE =
  "## install\n\nthis copy is generated for Codex by `tools/build.mjs` and published as the local marketplace `pstack-codex`.\n\n" +
  "```bash\n" +
  "git clone https://github.com/Finn-Aigc/pstack-codex.git\n" +
  "node pstack-codex/tools/install.mjs\n" +
  "```\n\n" +
  "`install.mjs` builds `plugins/pstack`, writes `poteto-agent` and `comment-sicko` into `$CODEX_HOME/agents/`, then registers the\n" +
  "marketplace and installs the plugin. the skills load as `pstack:<name>`. after changing `tools/` or refreshing the pinned upstream\n" +
  "snapshot, rerun `node tools/build.mjs && node tools/install.mjs`.\n";

const readme = files.get("README.md").toString("utf8");
const installAt = readme.indexOf("## install");
const nextHeading = readme.indexOf("\n## ", installAt + 1);
if (installAt < 0 || nextHeading < 0) throw new Error("README install section moved");
files.set("README.md", Buffer.from(readme.slice(0, installAt) + INSTALL_NOTE + "\n" + readme.slice(nextHeading + 1)));

rmSync(OUT, { recursive: true, force: true });
for (const [path, bytes] of files) {
  mkdirSync(dirname(join(OUT, path)), { recursive: true });
  writeFileSync(join(OUT, path), bytes);
}
for (const path of walk(OUT)) {
  const upstream = join(SRC, relative(OUT, path));
  const executable = existsSync(upstream) && (statSync(upstream).mode & 0o111) !== 0;
  chmodSync(path, executable ? 0o755 : 0o644);
}

mkdirSync(join(MARKET, ".agents/plugins"), { recursive: true });
writeFileSync(
  join(MARKET, ".agents/plugins/marketplace.json"),
  JSON.stringify(
    {
      name: "pstack-codex",
      interface: { displayName: "pstack (Codex)" },
      plugins: [
        {
          name: "pstack",
          source: { source: "local", path: "./plugins/pstack" },
          policy: { installation: "AVAILABLE" },
          category: "Developer Tools",
        },
      ],
    },
    null,
    2,
  ) + "\n",
);

// `install.mjs` rewrites this placeholder to the real marketplace checkout on the target machine.
const PLACEHOLDER = "$PSTACK_ROOT";
const preamble = (body, alsoReadPoteto) =>
  `You are a subagent running under Codex. Read ${PLACEHOLDER}/${ADAPTER} once before anything else; it maps Cursor tool names to Codex tool names.` +
  (alsoReadPoteto ? ` Then read ${PLACEHOLDER}/skills/poteto-mode/SKILL.md in full.` : "") +
  "\n\n" +
  body.replace(/^---\n[\s\S]*?\n---\n\n?/, "").trim() +
  "\n";

const agents = ["poteto-agent", "comment-sicko"];
const modelsFile = join(ROOT, "models.json");
const models = existsSync(modelsFile) ? JSON.parse(readFileSync(modelsFile, "utf8")) : {};
const modelLines = (name) => {
  const choice = models.agents?.[name] ?? models.default;
  if (!choice) return "";
  const [model, effort] = [choice.model, choice.effort].filter(Boolean);
  return (model ? `model = ${JSON.stringify(model)}\n` : "") +
    (effort ? `model_reasoning_effort = ${JSON.stringify(effort)}\n` : "");
};
const agentOut = join(MARKET, "agents");
rmSync(agentOut, { recursive: true, force: true });
mkdirSync(agentOut, { recursive: true });
for (const name of agents) {
  const src = files.get(`agents/${name}.md`);
  if (!src) continue;
  const text = src.toString("utf8");
  const desc = text.match(/^description:\s*(.+)$/m)?.[1]?.trim().replace(/^["']|["']$/g, "") ?? name;
  writeFileSync(
    join(agentOut, `${name}.toml`),
    `# generated by tools/build.mjs from upstream/pstack/agents/${name}.md; install.mjs copies this into $CODEX_HOME/agents/\n` +
      `name = ${JSON.stringify(name)}\n` +
      `description = ${JSON.stringify(desc)}\n` +
      modelLines(name) +
      `developer_instructions = """\n${
        preamble(text, name === "poteto-agent")
          .split("~/.cursor/plugins/")
          .join(`${PLACEHOLDER}/`)
          .replace(/"""/g, '\\"\\"\\"')
      }"""\n`,
  );
}

console.log(`${skills.length} skills -> ${OUT}`);
console.log(`${agents.length} custom agents -> ${agentOut}`);
