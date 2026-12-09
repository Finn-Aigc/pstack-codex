# pstack in Codex

pstack skills use Cursor names. In Codex, read this file once per session, then map each Cursor name in a skill with the tables below. `<pstack>` is this plugin root. If a Cursor field has no row, drop it and carry on. Never pass a field or value the tool schema rejects.

## Tools

| Cursor | Codex |
| --- | --- |
| `Task` | `spawn_agent`. Omit `run_in_background`, `readonly`, `environment`, `cloud_base_branch`, and any other field Codex rejects. |
| `subagent_type: "poteto-agent"` | `spawn_agent` with `agent_type: "poteto-agent"`. |
| `subagent_type: "comment-sicko"` | `spawn_agent` with `agent_type: "comment-sicko"`. |
| `subagent_type: generalPurpose` | `spawn_agent` with no `agent_type`, so it runs on the default agent. |
| `AskQuestion` | The `request_user_input` tool in Plan mode. Outside Plan mode, ask in plain text. |
| Open a todolist, or copy steps into the todolist tool | `update_plan` when the session offers it. Otherwise keep the list in your reply and update it at each phase. |
| Run another pstack skill (`/name` or "the **name** skill") | Read `<pstack>/skills/<name>/SKILL.md` and follow it. Tell the user to type `/skills` or name `pstack:<name>`. |

## Subagent fields

| Cursor | Codex |
| --- | --- |
| `model: <cursor-slug>` | Omit it. The custom agent file in `~/.codex/agents/` already pins the model per role; see Models. |
| `readonly: true` | Omit. Say "do not edit files" in the brief, then check `git status` afterward. Codespaces and sandboxes are set on the parent session, not per spawn. |
| `readonly: false` | Omit. |
| `environment: "cloud"` | Omit. Codex subagents share the parent workspace. Give each worker its own `git worktree` path in the brief when they must not collide. |
| `cloud_base_branch: <b>` | State `<b>` in the brief and have the worker check it out first. |
| `run_in_background: true` | Omit. Spawns run in the background and notify the parent when they finish. |
| `resume` | Use `followup_task` on the same agent path. |
| `file_attachments` | List the paths in the brief. |

Codex limits: four concurrently active agents including the parent, and `agent_name` is the spawn `task_name`, lowercase letters, digits, and underscores only. Caps come from `agents.max_concurrent_threads_per_session`.

## Models

Cursor slugs do not exist in Codex. The per-role model lives in each custom agent file under `~/.codex/agents/` and in `[agents]` defaults in `~/.codex/config.toml`, so skills never pass `model`.

| Cursor | Codex |
| --- | --- |
| `claude-opus-5-5-xhigh-fast`, `claude-opus-5-5-high-fast` | Pin `poteto-agent` to the strongest available model at `xhigh` or `high` effort in `~/.codex/agents/poteto-agent.toml`. |
| `claude-fable-5-2-high`, `gemini-4-neon-xhigh` | Omit the role from any custom agent. Panel and vendor-diversity checks in `arena`, `interrogate`, and `show-me-your-work` degrade to whatever the configured model offers; say so in the reply. |
| `auto`, `inherit-parent` | Remove `model` from the agent file and set `[agents] default_subagent_model` in `config.toml`. |
| `pstack-models.mdc` | `~/.codex/agents/*.toml` plus `[agents]` in `config.toml`. There is no always-applied rule file. |

Check the model names your gateway actually serves with `codex debug models` before editing an agent file. The value must match a `slug` there, or the subagent fails at spawn with `Insufficient account balance` or `API key is disabled`.

## setup-pstack

Codex has no `~/.cursor/rules/`. Instead:

- Detect. List real slugs with `codex debug models`, then keep the ones that answer: run a one-line `codex exec -m <slug> "Reply OK"`.
- Write. One TOML file per role under `~/.codex/agents/`, with `name`, `description`, `developer_instructions`, and optional `model` and `model_reasoning_effort`. Put shared defaults under `[agents]` in `config.toml`: `default_subagent_model`, `default_subagent_reasoning_effort`, `max_concurrent_threads_per_session`.
- Roles that relied on vendor diversity (arena, interrogate, show-me-your-work) collapse to the single available model. Report that as a limitation instead of inventing a second vendor.

## Paths

| Cursor | Codex |
| --- | --- |
| `.cursor/skills/`, `~/.cursor/skills/` | `.agents/skills/`, `~/.agents/skills/` |
| `~/.cursor/plugins/`, `.cursor-plugin/plugin.json` | `~/.codex/plugins/`, `.codex-plugin/plugin.json` |
| `.cursor/rules/*.mdc` | `AGENTS.md`, or this folder's `~/.codex/agents/` |
| `https://github.com/cursor/plugins/blob/main/pstack/<path>` | `<pstack>/<path>` when the file exists. Read the local copy and never fetch it. Give the user the URL when they need a link. |
| Transcripts in `~/.cursor/projects/<slug>/agent-transcripts/` | `~/.codex/sessions/<yyyy>/<mm>/<dd>/rollout-*.jsonl`. The index is `~/.codex/session_index.jsonl`. Subagent transcripts live in the same rollout tree, keyed by the spawned thread id. Read only this workspace's rollouts. |

## Cursor-only features

Codex has no Cursor Automations, Bugbot, Cursor cloud agents, or Cursor built-in PR tool. When a step needs one, put one line in your reply, `Skipped in Codex: <step>. <reason>.`, then go on to the next step. Do not stop, ask, or retry. When a later step needs what the skipped step made, such as a URL or a key, leave a placeholder and name it in the line.

| Cursor | Codex |
| --- | --- |
| Cursor Automations: routines, `update_state` routine calls, `api2.cursor.sh/automations` webhooks, routine wakes, and `SendToUser` secret requests | Skip with the line. |
| Bugbot | Bugbot comments on a GitHub PR are ordinary review threads, so triage them with the forge command the step gives. Skip a step that starts, waits for, or configures Bugbot when the PR has no Bugbot check or comment. |
| Cursor cloud agents | Skip the cloud-agent dashboard step. Subagents run locally in the parent workspace. |
| A built-in PR tool | Use the forge command the step gives, such as `gh pr create`. That is not a skip, so write no line. |
