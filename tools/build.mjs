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

// The upstream text names Cursor products Codex does not ship: Automations, cloud
// projects and agents, Custom Modes, Plan Mode, the cursor-team-kit plugin, the
// `/loop` and `/create-skill` built-ins, and the Grok bot webhook routine. A step
// that says "run /loop" cannot be followed here and would be narrated as done, so
// remove each reference rather than leave a Codex agent to invent a substitute.
// Attribution (the author's history at Cursor, the MIT copyright, the upstream
// repository link) is not instruction and stays.
function cut(path, from, to = from) {
  const text = files.get(path)?.toString("utf8");
  if (text === undefined) throw new Error(`missing file for cut: ${path}`);
  const start = text.indexOf(from);
  if (start < 0) throw new Error(`cut anchor not found in ${path}: ${from.slice(0, 70)}`);
  const stop = text.indexOf(to, start);
  if (stop < 0) throw new Error(`cut end not found in ${path}: ${to.slice(0, 70)}`);
  files.set(path, Buffer.from(text.slice(0, start) + text.slice(stop + to.length)));
}

function swap(path, pairs) {
  const text = files.get(path)?.toString("utf8");
  if (text === undefined) throw new Error(`missing file for swap: ${path}`);
  let next = text;
  for (const [from, to] of pairs) {
    if (!next.includes(from)) throw new Error(`swap anchor not found in ${path}: ${from.slice(0, 70)}`);
    next = next.split(from).join(to);
  }
  files.set(path, Buffer.from(next));
}

swap("skills/poteto-mode/SKILL.md", [
  [
    "- Before commit → `/deslop` from the `cursor-team-kit` plugin. Before review → **no-comments**.\n- Shipping UI / IDE / CLI → `control-ui` or `control-cli` from `cursor-team-kit`.\n",
    "- Before commit → **no-comments**.\n",
  ],
  ["- PR status → the **Babysit** playbook, not Cursor's built-in babysit skill. Landing a green stack", "- PR status → the **Babysit** playbook. Landing a green stack"],
]);

swap("skills/poteto-help/SKILL.md", [
  [
    "pstack is built for Cursor. This copy is generated for Codex by `~/.codex/pstack-codex/build.mjs` and installed as a local marketplace, so the\nskills load as `pstack:<name>` and the two custom agents live in `~/.codex/agents/`. Codex has no per-role model on spawn, so the agent files\npin the model, and a step that needs a Cursor-only feature, such as Bugbot or Automations, is skipped with a one-line note.\n\nCodex reads the same skills, because they use the Agent Skills format. Two things differ from Cursor. There is no Custom Mode, so `/poteto-mode`\nattaches to the message it is typed in. And a subagent runs on the model pinned in its `~/.codex/agents/` file rather than a per-spawn model.",
    "This copy is generated for Codex by `tools/build.mjs` and installed as a local marketplace, so the skills load as `pstack:<name>` and the\ntwo custom agents live in `~/.codex/agents/`. Codex has no per-role model on spawn, so the agent files pin the model.\n\n`/poteto-mode` attaches to the message it is typed in. Name it again at the start of each task. A subagent runs on the model pinned in its\n`~/.codex/agents/` file, not a per-spawn model.",
  ],
  [
    "| Build a page whose buttons wake a Grok Bot over a webhook | [`/make-bot-ui`](../make-bot-ui/SKILL.md) |\n",
    "",
  ],
  [
    "Not in pstack:\n\n- `/deslop`, `control-cli`, and `control-ui` ship in the `cursor-team-kit` plugin.\n- `/loop` and `/create-skill` are Cursor built-ins.\n- pstack has no `/orchestrate` skill. If the slash menu shows `/orchestrate`, another plugin provides it.\n",
    "Not in pstack:\n\n- pstack has no `/orchestrate` skill. If the slash menu shows `/orchestrate`, another plugin provides it.\n",
  ],
  [
    "Without `/poteto-mode`, a phrase such as \"babysit this pr\" can start Cursor's own skill for the same job instead. The Playbooks section of",
    "The Playbooks section of",
  ],
  [
    "pstack has no planning skill. Cursor's Plan Mode works alongside it. For work that spans phases or stacked PRs, asking `/poteto-mode` for a plan runs",
    "pstack has no planning skill. For work that spans phases or stacked PRs, asking `/poteto-mode` for a plan runs",
  ],
  [
    "| Run parallel checks over slices, or race workers, as cloud agents | [`/swarm`](../swarm/SKILL.md) |",
    "| Run parallel checks over slices, or race workers | [`/swarm`](../swarm/SKILL.md) |",
  ],
  [
    "| An overnight run moved but finished nothing | `/loop` needs a check that can pass or fail, not a duration. See [guide page 7](../../docs/guide/07-overnight.md). |",
    "| An overnight run moved but finished nothing | The watcher needs a check that can pass or fail, not a duration. See [guide page 7](../../docs/guide/07-overnight.md). |",
  ],
]);

swap("skills/automate-me/SKILL.md", [
  [
    "This skill orchestrates three others: an inline mining pass (see step 1), Cursor's built-in `create-skill` (authoring), and the **unslop** skill (prose discipline). It sequences them. It doesn't replace them.",
    "This skill orchestrates two others: an inline mining pass (see step 1) and the **unslop** skill (prose discipline). It sequences them. It doesn't replace them.",
  ],
  [
    "Use Cursor's built-in `create-skill` skill to author the skill. Placement:",
    "Write the skill by hand, following the frontmatter and structure the other skills here use. Placement:",
  ],
  [
    "- Frontmatter formatting: follow `create-skill`'s YAML rules.",
    "- Frontmatter formatting: follow the YAML the other skills here use.",
  ],
  [
    "Apply the **unslop** skill and `create-skill`'s writing guidelines to every line.",
    "Apply the **unslop** skill and the rest of this skill's writing guidelines to every line.",
  ],
  [
    "A `create-skill`-style test/iterate benchmark loop isn't useful here.",
    "A benchmark loop in that style isn't useful here.",
  ],
  [
    "- User wants a task-specific skill (not working conventions): `create-skill` alone, no mining required.",
    "- User wants a task-specific skill (not working conventions): write it directly, no mining required.",
  ],
  [
    "Drafts or revises a personal -mode skill via create-skill + unslop,",
    "Drafts or revises a personal -mode skill and runs it through unslop,",
  ],
]);

swap("skills/poteto-mode/playbooks/authoring-a-skill.md", [
  [
    "1. Use the **create-skill** skill (Cursor's built-in for authoring SKILL.md files).",
    "1. Write the SKILL.md by hand, following the frontmatter and structure the skills here use.",
  ],
]);

swap("skills/poteto-mode/playbooks/autonomous-run.md", [
  [
    "2. Pick the wake mechanism using Cursor's `/loop` command (a built-in, not a pstack skill). An event to watch",
    "2. Pick the wake mechanism. Codex has no `/loop`, so run the watcher as a background subagent that polls, or as a `sleep` between checks in one shell command. An event to watch",
  ],
]);

swap("skills/poteto-mode/playbooks/bug-fix.md", [
  [
    " Don't guess. Drive a long or stubborn hunt with Cursor's `/loop` command. Confirm",
    " Don't guess. Drive a long or stubborn hunt by rerunning the repro in a `sleep` loop. Confirm",
  ],
]);

swap("skills/poteto-mode/playbooks/shipping.md", [
  ["under `/loop` until it reports `COMPLETE` at the ceiling", "in a `sleep` loop until it reports `COMPLETE` at the ceiling"],
  [
    "One verifier per PR, each a Cursor cloud agent, runs the change the way a user would with the matching control skill (such as `control-ui` or `control-cli` from `cursor-team-kit`), parent against head,",
    "One verifier per PR, each a fresh subagent with its own worktree, runs the change the way a user would through a named driver, parent against head,",
  ],
]);

swap("skills/poteto-mode/playbooks/autopilot-full.md", [
  [
    "The code is ready only after the slop-strip (the `deslop` skill from the `cursor-team-kit` plugin (`/deslop`)) and the `/no-comments` pass",
    "The code is ready only after the `/no-comments` pass",
  ],
  [
    "   On the operator's go, arm `/loop 1h` to audit until no delegated work is left,",
    "   On the operator's go, audit once an hour until no delegated work is left,",
  ],
  [
    "Each owner is a Cursor cloud agent that builds,",
    "Each owner is a `poteto-agent` subagent with its own worktree that builds,",
  ],
  [
    "through its control skill (such as `control-ui` or `control-cli` from `cursor-team-kit`) or a named driver",
    "through a named driver that exercises the real surface",
  ],
]);

swap("skills/poteto-mode/playbooks/opening-a-pr.md", [
  [
    " Run `/deslop` from `cursor-team-kit` over the diff before commit.",
    "",
  ],
]);

swap("README.md", [
  ["this turns cursor into a real engineering team.", "this turns an agent into a real engineering team."],
  ["**cursor gives you the best of all worlds.**", "**pstack gives you the best of all worlds.**"],
  [
    "pick `/poteto-mode` from the `/` menu before you type your task, so cursor attaches the skill to the message.",
    "name `/poteto-mode` at the start of your task, so it attaches to the message.",
  ],
  [
    "to keep [`/poteto-mode`](./skills/poteto-mode/SKILL.md) on across turns, pick it from the `/` menu and press option+enter (mac) or alt+enter (windows) instead of enter. that makes it a [custom mode](https://cursor.com/docs/skills#using-a-skill-as-a-custom-mode), which cursor offers in the agents window and the cli. it stays in context every turn until you exit the mode. plain enter attaches it to one message only.",
    "Codex has no Custom Mode, so `/poteto-mode` attaches to the message it is typed in. Name it again at the start of each task, or ask for \"poteto mode\" in plain words.",
  ],
  [
    "[`/poteto-mode`](./skills/poteto-mode/SKILL.md) works extremely well with cursor's `/loop` command. you can make cursor work for many hours without sacrificing rigor.",
    "long runs work when the agent re-checks a finish condition on a timer. [`/poteto-mode`](./skills/poteto-mode/SKILL.md) can carry work for many hours at the same standard of rigor.",
  ],
  [
    "you want to pick which models pstack uses per role. detects your models and writes a config rule.",
    "you want to pick which models pstack uses per role. detects your models and writes the agent files.",
  ],
  [
    "cursor already has a great plan mode which works great with pstack.",
    "Codex has a plan mode that works well with pstack.",
  ],
  [
    "it detects the models you have access to and writes a small always-applied rule mapping each role (code, judgment, the review panels) to a model. every skill reads it and falls back to sensible defaults when the rule is absent, so you override only what you want.",
    "it detects the models you have access to and writes one TOML file per agent plus the shared `[agents]` defaults, mapping each role (code, judgment, the review panels) to a model. a role with no agent file keeps the skill's default, so you override only what you want.",
  ],
  [
    "when a default changes, a rule written before the change still pins the old default until you run `/setup-pstack` again. that run replaces the old defaults it recognizes and keeps any other role whose model differs from the default. to drop a pin it does not recognize, delete that role's line or the file first.",
    "when a default changes, an agent file written before the change still pins the old default until you run `/setup-pstack` again. that run replaces the old defaults it recognizes and keeps any other role whose model differs from the default. to drop a pin it does not recognize, delete that agent file, then start a new chat.",
  ],
  [
    "and routes through pstack underneath. you keep pstack as the base",
    "and follows the skills under pstack. you keep pstack as the base",
  ],
]);
cut("README.md", "## not shipped here", "install `cursor-team-kit` alongside pstack if you want the full set.\n\n");
cut("README.md", "## automations", "benny runs on cursor automations, so it is cursor-only.\n\n");

swap("docs/guide/01-setup.md", [
  [
    "In a Cursor chat, run:\n\n```text\n/add-plugin pstack\n```\n\nCursor confirms the plugin is installed.\n\nIn Claude Code, run `/plugin marketplace add cursor/plugins`, then `/plugin install pstack@cursor-plugins`. Claude Code prefixes plugin commands, so each command in this guide takes a `pstack:` prefix there, such as `/pstack:setup-pstack`, which writes its model rule to `~/.claude/rules/pstack-models.md`. The [Claude Code adapter](https://github.com/cursor/plugins/blob/main/pstack/docs/harness/claude-code.md) covers the other differences.",
    "This copy is generated for Codex and installed as a local marketplace:\n\n```bash\ngit clone https://github.com/Finn-Aigc/pstack-codex.git\nnode pstack-codex/tools/install.mjs\n```\n\nStart a new chat afterwards. The skills load as `pstack:<name>`, and the two custom agents land in `~/.codex/agents/`.",
  ],
  [
    "From here you can type normal follow-ups. To keep `/poteto-mode` on for the whole chat, pick it from the `/` menu with Option+Enter (Mac) or Alt+Enter (Windows) instead of Enter. That makes it a [Custom Mode](https://cursor.com/docs/skills#using-a-skill-as-a-custom-mode), which stays in context on every turn until you exit it. Custom Modes are available in the Agents Window and the CLI. Plain Enter attaches the skill to one message, and it fades as the chat moves on.",
    "From here you can type normal follow-ups. Codex has no Custom Mode, so `/poteto-mode` attaches to the message it is typed in and fades as the chat moves on. Name it again at the start of each task, or ask for \"new task\" to rematch the playbook.",
  ],
  [
    "It writes `~/.codex/agents/ plus [agents] in ~/.codex/config.toml`, a small rule every pstack skill reads.",
    "It writes one agent file per role under `~/.codex/agents/` and the shared `[agents]` defaults in `~/.codex/config.toml`. A role with no agent file keeps the skill's default.",
  ],
]);

swap("docs/guide/02-poteto-mode.md", [
  [
    "If you run several agents against one repository on one computer, they will fight over the working tree, the ports, and the build output. The cleanest isolation is a [cloud subagent](https://cursor.com/docs/subagents#cloud-subagents). Each one gets its own VM and branch, so it can install dependencies, run your app, and record video of the result without touching your machine. Type `/in-cloud` before the task, or ask the parent chat to hand work to cloud subagents.",
    "If you run several agents against one repository on one computer, they will fight over the working tree, the ports, and the build output. Codex subagents share the parent workspace, so give each one its own `git worktree` path. Each task then installs and builds in its own tree without touching the others.",
  ],
]);

swap("docs/guide/07-overnight.md", [
  [
    "/loop until done. if you're truly stuck after a few hours, stop and write up why.",
    "keep checking until done. if you're truly stuck after a few hours, stop and write up why.",
  ],
  [
    "- `/loop` is Cursor's built-in wake mechanism, not a pstack skill. The [Autonomous run playbook](../../skills/poteto-mode/playbooks/autonomous-run.md) uses it to re-check the finish condition on events or a heartbeat.",
    "- Codex has no `/loop`. The [Autonomous run playbook](../../skills/poteto-mode/playbooks/autonomous-run.md) re-checks the finish condition on events or a heartbeat, using a background watcher subagent or a `sleep` loop in one shell command.",
  ],
  [
    "tell the agent to pause, or that you're about to go offline or restart Cursor.",
    "tell the agent to pause, or that you're about to go offline or restart the machine.",
  ],
  [
    "A [Cursor Project](https://cursor.com/blog/projects) gives one coordinator agent a persistent thread. The coordinator doesn't write code. It directs subagents, which run in the cloud by default, so the work continues when your laptop is closed. Start your prompts to the coordinator with `/poteto-mode`, and the subagents it spawns follow the playbooks.",
    "One coordinator chat can hold a body of work across many turns. The coordinator doesn't write code. It directs subagents, which run while the chat stays open, and it can spawn them in parallel. Start your prompts to the coordinator with `/poteto-mode`, and the subagents it spawns follow the playbooks.",
  ],
  ["## Run many projects in parallel", "## Run many bodies of work in parallel"],
  [
    "pstack ships this as a dormant [automation pack](https://github.com/cursor/plugins/blob/main/pstack/automations/benny/README.md) for Slack issue reports. One automation triages each report. The other reproduces confirmed bugs and may prepare a small draft fix. Point an agent at its [`FOR_AGENTS.md`](https://github.com/cursor/plugins/blob/main/pstack/automations/benny/FOR_AGENTS.md) and name the target repository to set it up.",
    "pstack does not ship a scheduler for this. Run the same stages as separate tasks, and hand each one the evidence the last stage produced.",
  ],
  [
    "you'll wake up to four hours of motion instead of a result. Give `/loop` a predicate that can pass or fail.",
    "you'll wake up to four hours of motion instead of a result. Give the watcher a predicate that can pass or fail.",
  ],
]);

swap("docs/guide/09-make-it-yours.md", [
  [
    "which routes through Cursor's built-in `create-skill`, validates the frontmatter and links,",
    "which writes the SKILL.md by hand, validates the frontmatter and links,",
  ],
  [
    "It drafts `.agents/skills/<your-name>-mode/SKILL.md` through Cursor's built-in `create-skill` flow,",
    "It drafts `.agents/skills/<your-name>-mode/SKILL.md` by hand in the same shape as the shipped skills,",
  ],
]);
cut("docs/guide/09-make-it-yours.md", "## Build a bot UI with `/make-bot-ui`", "The skill also covers exposing the page on Tailscale.\n\n");

swap("docs/guide/05-build-and-clean.md", [
  [
    "The [Opening a PR playbook](../../skills/poteto-mode/playbooks/opening-a-pr.md) runs `/deslop` on the diff before each commit, and poteto-mode applies [`/unslop`](../../skills/unslop/SKILL.md) to the PR description and commit bodies. `/deslop` ships in the `cursor-team-kit` plugin, not in pstack. If you don't have it, ask for the same outcome in plain words: remove narrating comments, unsupported guards, dead compatibility paths, and unrelated edits.",
    "The [Opening a PR playbook](../../skills/poteto-mode/playbooks/opening-a-pr.md) applies [`/no-comments`](../../skills/no-comments/SKILL.md) on the diff before each commit, and poteto-mode applies [`/unslop`](../../skills/unslop/SKILL.md) to the PR description and commit bodies. Together they remove narrating comments, unsupported guards, dead compatibility paths, and unrelated edits.",
  ],
  [
    "The division of labor is worth keeping straight. `/deslop` cleans slop out of the code, `/unslop` cleans it out of prose, and `/no-comments` hands the comments to a reviewer who didn't write them.",
    "The division of labor is worth keeping straight. `/no-comments` hunts comments in the code, `/unslop` cleans prose, and a fresh reviewer who didn't write the change gets the comments to judge.",
  ],
  [
    "If the diff feels padded, say `deslop it` before you commit, not after review calls it out.",
    "If the diff feels padded, run `/no-comments` and `/unslop` before you commit, not after review calls it out.",
  ],
]);

swap("docs/guide/10-recipes-and-pitfalls.md", [
  [
    "with pinned cards reading /how, /tdd, and /loop above the counter.",
    "with pinned cards reading /how, /tdd, and /verify above the counter.",
  ],
  [
    "- **A vague finish condition.** \"make it better\" gives `/loop` nothing to check. Give a command or artifact that can pass or fail.",
    "- **A vague finish condition.** \"make it better\" gives the watcher nothing to check. Give a command or artifact that can pass or fail.",
  ],
  [
    "They overwrite each other, and nobody can tell which agent changed what. Run them as cloud agents, or say",
    "They overwrite each other, and nobody can tell which agent changed what. Give each one its own worktree, or say",
  ],
]);

// `the control skill` pointed at cursor-team-kit's control-ui and control-cli, which
// Codex does not have. The port's own equivalent is a project-local `verify-<app>`
// skill, so point each step there instead of leaving a reference with nothing behind it.
for (const playbook of [
  "bug-fix",
  "perf-issue",
  "runtime-forensics",
  "prototype",
  "visual-parity",
  "refactoring",
]) {
  const path = `skills/poteto-mode/playbooks/${playbook}.md`;
  const text = files.get(path).toString("utf8");
  files.set(
    path,
    Buffer.from(
      text.replace(
        /via the (?:matching |relevant )?control skill/g,
        "via the project's `verify-<app>` skill",
      ),
    ),
  );
}

// No shipped skill drives Cursor Automations or the cloud-agent dashboard anymore, so
// those rows can never fire. Keep the section for the two cases that still occur: a
// PR with no Bugbot comment, and a step that wants a built-in PR tool.
swap("docs/harness/codex.md", [
  [
    "| Cursor Automations: routines, `update_state` routine calls, `api2.cursor.sh/automations` webhooks, routine wakes, and `SendToUser` secret requests | Skip with the line. |\n| Bugbot | Bugbot comments on a GitHub PR are ordinary review threads, so triage them with the forge command the step gives. Skip a step that starts, waits for, or configures Bugbot when the PR has no Bugbot check or comment. |\n| Cursor cloud agents | Skip the cloud-agent dashboard step. Subagents run locally in the parent workspace. |\n",
    "| Bugbot | Bugbot comments on a GitHub PR are ordinary review threads, so triage them with the forge command the step gives. Skip a step that starts, waits for, or configures Bugbot when the PR has no Bugbot check or comment. |\n",
  ],
  [
    "Codex has no Cursor Automations, Bugbot, Cursor cloud agents, or Cursor built-in PR tool. When a step needs one, put one line in your reply, `Skipped in Codex: <step>. <reason>.`, then go on to the next step.",
    "Codex has no Bugbot runner or Cursor built-in PR tool. When a step needs one, put one line in your reply, `Skipped in Codex: <step>. <reason>.`, then go on to the next step.",
  ],
]);

swap("docs/guide/02-poteto-mode.md", [
  [
    "Short works because the playbook holds the structure, and a Custom Mode keeps `/poteto-mode` in context on every turn.",
    "Short works because the playbook holds the structure. Codex has no Custom Mode, so name `/poteto-mode` again when you start the next task.",
  ],
]);

swap("skills/poteto-help/references/prompting.md", [
  ["Write done as checks every iteration can run, and give `/loop` that predicate.", "Write done as checks every iteration can run, and give the watcher that predicate."],
]);

swap("skills/poteto-help/references/recipes.md", [
  ["don't ask me before committing. /loop until done.", "don't ask me before committing. keep checking until done."],
]);

swap("skills/poteto-mode/playbooks/visual-parity.md", [
  [
    "A nonzero diff is a fail. Investigate the pixel delta. `/loop` per component until the diff is zero.",
    "A nonzero diff is a fail. Investigate the pixel delta, and repeat the diff per component until it is zero.",
  ],
]);

swap("docs/guide/07-overnight.md", [
  [
    "It's a checkable finish condition, an isolated worktree or cloud agent, and a decision log you audit in the morning.",
    "It's a checkable finish condition, one git worktree per task so parallel work cannot collide, and a decision log you audit in the morning.",
  ],
  [
    "Every loop above still waits for you to start it. A scheduled or event-driven automation removes that step.",
    "Every loop above still waits for you to start it. A Codex automation, scheduled or event-driven, removes that step.",
  ],
  ["- Give each body of work its own Project, such as", "- Give each body of work its own chat and its own git worktree, such as"],
  [
    "- Drag related chats into the Project, finished ones included. They become context for every agent in it.",
    "- Keep the chats that belong to one body of work together, finished ones included. They become context for every agent in it.",
  ],
  ["One prompt can carry a whole Project, from research through execution:", "One prompt can carry a whole body of work, from research through execution:"],
]);

swap("docs/guide/06-verify-and-ship.md", [
  [
    "Run this at least once a day, ideally from a scheduled automation so nobody has to remember:",
    "Run this at least once a day, ideally from a Codex automation so nobody has to remember:",
  ],
]);

swap("docs/guide/README.md", [
  [
    "an overnight contract, a decision log you can audit, and Projects and automations that scale past one agent.",
    "an overnight contract, a decision log you can audit, and automations that scale past one agent.",
  ],
]);

// `make-bot-ui` drives a Cursor Automations webhook routine end to end, and Codex
// has no routine API, so the skill cannot be followed here at all. Drop it rather
// than ship a page that tells an agent to call a product endpoint that will 404.
for (const key of [...files.keys()]) {
  if (key === "skills/make-bot-ui" || key.startsWith("skills/make-bot-ui/")) files.delete(key);
}
swap("README.md", [["| [`/make-bot-ui`](./skills/make-bot-ui/SKILL.md) | you want a page or dashboard whose buttons wake a Grok Bot over a webhook, including the sender-key handoff and Tailscale. |\n", ""]]);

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
  "A spawn takes no `readonly`, no `environment`, and no `model`. Put what you would have passed there in the `message` instead.",
  "",
  "**Model per role.** Codex takes the model from `~/.codex/agents/<agent>.toml`, so a skill never passes a slug.",
  "Set shared defaults under `[agents]` in `~/.codex/config.toml`: `default_subagent_model`,",
  "`default_subagent_reasoning_effort`, and `max_concurrent_threads_per_session`.",
  "Raise or lower effort with the agent file or the `[agents]` default, not per call.",
  "",
  "**Concurrency.** Codex allows four active agents including the parent. Fan out in batches of three, drain, then spawn the next batch.",
  "",
  "**No vendor diversity.** Panel and cross-vendor checks in `arena`, `interrogate`, and `show-me-your-work` have one model to draw on.",
  "Run the seats anyway when the work benefits from independent attempts, and say once that the seats shared a model. Never invent a second vendor.",
  "",
  "",
].join("\n");
files.set(potetoPath, Buffer.from(poteto.slice(0, startAt) + codexSubagents + poteto.slice(endAt)));
swap(potetoPath, [
  [
    "Routed workflow skills (`interrogate`, `swarm`) set their own `subagent_type`. Respect it.",
    "Routed workflow skills (`interrogate`, `swarm`) set their own `agent_type`. Respect it.",
  ],
]);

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

const shipped = readdirSync(join(OUT, "skills")).filter((name) => existsSync(join(OUT, "skills", name, "SKILL.md")));
console.log(`${shipped.length} skills -> ${OUT}`);
if (shipped.length !== skills.length) console.log(`dropped ${skills.length - shipped.length}: ${skills.filter((s) => !shipped.includes(s)).join(", ")}`);
console.log(`${agents.length} custom agents -> ${agentOut}`);
