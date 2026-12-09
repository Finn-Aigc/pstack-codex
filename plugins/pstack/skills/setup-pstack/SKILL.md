---
name: setup-pstack
description: Configure which models pstack uses per role and at what reasoning budget in Codex. Detects the models your gateway actually serves and writes ~/.codex/agents/*.toml plus [agents] defaults. Use for /setup-pstack, "configure pstack models", "pstack budget", or changing pstack's model choices.
---

# Setup pstack

In Codex, read [the Codex adapter](../../docs/harness/codex.md) once per session before you follow this skill. It maps the Cursor names in pstack skills to Codex, and its tables win wherever the two disagree.

In Codex, per-role models live in two places: `~/.codex/agents/<agent>.toml` for the agents pstack ships, and `[agents]` in `~/.codex/config.toml` for shared defaults. There is no always-applied rules file, and a skill never passes `model` to a spawn.

## Steps

### 1. Detect models you can actually use

Two checks, both required. A slug that appears in `codex debug models` can still fail at the gateway.

1. List the catalog: `codex debug models`, and keep each `slug`.
2. Probe each candidate once: `codex exec -m <slug> "Reply with exactly OK"`. Keep only the slugs that print `OK`.

Common failures you will see, and what they mean:

- `Insufficient account balance` or `API key is disabled` means this gateway cannot serve that vendor. Drop the slug.
- `Unknown model` means the slug is not in the current catalog. Drop it.

Never write a slug you did not probe. `auto` and `inherit-parent` are not slugs, so leave `model` out to mean "parent model".

### 2. Load current state

Read every file in `~/.codex/agents/`, plus the `[agents]` table in `~/.codex/config.toml`. Treat existing values as the current choices. If nothing exists, start from the defaults in step 4.

### 3. Ask for a budget

Ask in plain text (Codex has no multi-choice question tool outside Plan mode). Offer these three labels and name the current one:

- `small`: `medium` effort.
- `medium`: `high` effort.
- `large`: `xhigh` effort.

### 4. Show roles and confirm

Show every role with the model and effort you propose, and mark any slug missing from the probe set. Ask whether to accept or change specific roles. Two hard limits to state up front:

- **One vendor only.** If step 1 left a single vendor, vendor-diverse roles (`arena runners`, `arena cross-judge pool`, `interrogate reviewers`) collapse to that vendor. Offer repeated runs on the same model instead of inventing a second vendor.
- **No per-call model.** Codex takes the model from the agent file or `[agents]`, so a role change means editing a file, not passing `model`.

### 5. Write

Agent files, one per agent under `~/.codex/agents/`:

```toml
name = "poteto-agent"
description = "pstack poteto-mode delegate."
model = "<a slug from step 1>"
model_reasoning_effort = "xhigh"
developer_instructions = """
<paste the existing developer_instructions unchanged>
"""
```

Never rewrite `developer_instructions`. Read the file, change only `model` and `model_reasoning_effort`, write the rest back byte for byte.

Shared defaults in `~/.codex/config.toml`:

```toml
[agents]
default_subagent_model = "<a slug from step 1>"
default_subagent_reasoning_effort = "high"
max_concurrent_threads_per_session = 3
```

`max_concurrent_threads_per_session` excludes the parent. Four total active agents is the practical ceiling, so 3 leaves one slot for the parent.

Keep config edits idempotent: replace the `[agents]` table if it exists, never append a second one.

### 6. Confirm

Tell the user which files changed, and that new sessions pick them up. Re-running this skill updates them in place.

### 7. Offer a verification skill (optional)

Check whether the project has a way to drive the real app for proof (a `verify-*` skill, or an existing harness). If not, offer once: "want a project-local verification skill, so agents can drive the app the way a user does and prove changes work? I can generate one with `/create-verification-skill`." On yes, read `../create-verification-skill/SKILL.md` and follow it. On no, move on.

### 8. Offer a formal verification skill (optional)

Check whether the project already has a formal verification skill. If not, offer once: "want a formal verification skill, so agents can prove a key property holds in every case in scope, not only the cases tests reach? I can generate one with `/create-formal-verification-skill`." On yes, read `../create-formal-verification-skill/SKILL.md` and follow it. On no, move on.
