# pstack for Codex

A Codex port of [pstack](https://github.com/cursor/plugins/tree/main/pstack) by Lauren Tan (MIT). pstack was written for Cursor, and the upstream repo also ships a Claude Code build. This repository generates a Codex build from the pinned upstream snapshot, so all 60 skills load as `pstack:<name>` and the two subagents resolve through Codex custom agents.

Not affiliated with Cursor or Lauren Tan. Uninstall by removing the marketplace and the two agent files.

## Install

Requires Node 18+ and a `codex` CLI on `PATH`.

```bash
git clone https://github.com/Finn-Aigc/pstack-codex.git
cd pstack-codex
node tools/sync-upstream.mjs --no-build   # fetch the pinned upstream snapshot
node tools/build.mjs                      # generate plugins/pstack and agents/
node tools/install.mjs                    # write ~/.codex/agents/*.toml, register marketplace, install plugin
```

Start a new Codex chat afterwards. Skills appear as `pstack:poteto-mode`, `pstack:arena`, `pstack:unslop`, and so on.

If you run pstack's own `setup-pstack` skill later, it rewrites `~/.codex/agents/*.toml` and `[agents]` in `~/.codex/config.toml` in place. It does not touch this checkout.

## Choose a model

`models.json` sets the model every generated agent pins. Edit it, then rerun `node tools/build.mjs && node tools/install.mjs`.

```json
{
  "default": { "model": "lsme/deepseek-v4.1-flash-1017", "effort": "high" },
  "agents": {
    "poteto-agent": { "model": "lsme/deepseek-v4.1-flash-1017", "effort": "high" },
    "comment-sicko": { "model": "lsme/deepseek-v4.1-flash-1017", "effort": "high" }
  }
}
```

Verify the slug is served before you commit to it. A slug that exists in `codex debug models` can still fail at the gateway.

```bash
codex debug models
codex exec -m <slug> "Reply with exactly OK"
```

An empty `model` keeps the agent on the `[agents]` default, or on the parent model when no default is set.

## What the build changes

The generator rewrites the upstream skills into Codex forms rather than shipping them verbatim. Three groups of edits:

- **Agents.** `poteto-agent` and `comment-sicko` become TOML files in `~/.codex/agents/`, each pinning a model. Upstream's `agents/*.md` files never load in Codex, which validates `agent_type` against registered custom agents.
- **Tool names.** `Task` becomes `spawn_agent`; `subagent_type` becomes `agent_type`; `AskQuestion` becomes `request_user_input`. Fields Codex rejects are dropped: `run_in_background`, `readonly`, `environment`, `cloud_base_branch`, and per-spawn `model`. `tools/adapter/codex.md` lists the full mapping and is copied into the plugin as `docs/harness/codex.md`.
- **Paths and models.** `~/.cursor/skills` becomes `~/.agents/skills`; `pstack-models.mdc` becomes agent files plus `[agents]`; agent transcripts move to `~/.codex/sessions/`. Cursor model slugs are removed, and `tools/overrides/` replaces `setup-pstack` with a Codex version that probes real slugs.

## Limits

- **One vendor.** Codex resolves a subagent's model from its agent file, so all agents share one model unless you add agent files that pin others. Roles built on cross-vendor review (`arena`, `interrogate`, `show-me-your-work`) run with one model and say so in their reply.
- **Four agents.** Codex caps concurrently active agents, including the parent. The ported skills fan out in batches of three.
- **Cursor-only steps skip.** Bugbot, Cursor Automations, and Cursor cloud agents have no Codex equivalent. Skills emit one `Skipped in Codex: ...` line and continue.
- **Rebuild after upstream changes.** The repo pins a commit in `upstream/REV`. Refresh and rebuild with `node tools/sync-upstream.mjs`.

## Layout

```
.agents/plugins/marketplace.json   local marketplace entry
plugins/pstack/                    generated plugin (committed)
agents/                            generated custom agent TOMLs with a $PSTACK_ROOT placeholder
tools/build.mjs                    generator
tools/install.mjs                  writes agents, registers marketplace, installs plugin
tools/sync-upstream.mjs            fetch the pinned cursor/plugins commit and rebuild
tools/adapter/codex.md             Cursor to Codex mapping
tools/overrides/                   hand-written skill replacements
models.json                        per-agent model choice
upstream/REV                       pinned cursor/plugins commit
```

## Licence

Generated content derives from pstack, MIT, copyright Lauren Tan. See [LICENSE](LICENSE).
