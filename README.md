# yt-skill

Convert YouTube tutorials into Obsidian vault notes and/or Cursor agent skills.

## Requirements

- Node.js 20+
- `yt-dlp` installed on your system
- `ffmpeg` installed on your system
- `whisper` CLI available for audio fallback transcription

## Install

```bash
npm install
npm link
```

## Commands

```bash
yt-skill ingest content <url> [options]
yt-skill ingest skill <url> [options]
yt-skill <url> [options]   # deprecated → ingest content
```

| Command | Output |
|---------|--------|
| `ingest content` | Obsidian note under `VAULT_DIR` with YAML frontmatter, dynamic bucket routing, delimited `_index` update, and `_Agent_Inbox` stub |
| `ingest skill` | Cursor `SKILL.md` (+ `reference.md`) under project `.cursor/skills/` by default |
| `ingest content --dual` | Content path, then skill path, one extract pass |

### Content options

| Flag | Description |
|------|-------------|
| `--bucket <path>` | Override classifier (relative to vault, e.g. `AI_Engineering`) |
| `--vault <dir>` | `03_Resources` directory (else `VAULT_DIR`) |
| `--dual` | Also write Cursor skill after content |
| `--overwrite` | Replace existing note |
| `--no-creative-log` | Skip creative appendix (on by default for content) |

### Skill options

| Flag | Description |
|------|-------------|
| `--project` | Write to `{gitRoot}/.cursor/skills/` |
| `--global` | Promote to `~/.cursor/skills/` |
| `--out <dir>` | Explicit skills root for this run |
| `--creative-log` | Include speculative creative log (off by default for skills) |
| `--overwrite` | Replace existing `SKILL.md` |

### Shared options

`--lang`, `--verbose`, `--audio-only`, `--no-artifacts`, `--help`

### Skill path precedence

1. `--out` / `--global` / `--project`
2. `CURSOR_SKILL_DIR`
3. Project-local default: `{git rev-parse --show-toplevel}/.cursor/skills/`

Project-local is the staging tier (git-tracked). `--global` is explicit promotion. The resolver never walks to a parent repo’s `.cursor/`.

## Vault routing (`ingest content`)

1. Scan `VAULT_DIR` for content buckets (folders with `_index.md` or markdown; skip `_Inbox`, `Docs`, `Excalidraw`, hidden dirs).
2. Classify with OpenRouter (`YT_SKILL_CLASSIFY_MODEL`, default Nemotron free).
3. On success (`confidence >= 0.6` and valid bucket): write note under that bucket; append a wikilink inside `%% BEGIN YOUTUBE INGEST %%` … `%% END YOUTUBE INGEST %%` on `_index.md` only.
4. On failure / low confidence / no API key: write to `_Inbox/` with `status: needs-review`.

Frontmatter (no `vector-sync` — OpenClaw eligibility is mount topology):

```yaml
---
title: Title of Video
source: https://youtube.com/watch?v=...
video_id: AbJOa5SKMgk
channel: Channel Name
type: youtube-skill
created: 2026-07-29
bucket: Infosec/Blue-Team
tags:
  - youtube
  - blue-team
---
```

## Agent inbox stub

Both commands emit a short retrieval stub under `99_System/_Agent_Inbox/` (neither vault notes nor Cursor skills are inside the gateway’s indexed mounts by default).

Resolution order: `AGENT_INBOX_DIR` → `VAULT_ROOT/99_System/_Agent_Inbox` → parent of `VAULT_DIR` when it ends with `03_Resources`.

## Environment

| Variable | Purpose |
|----------|---------|
| `OPENROUTER_API_KEY` | Extraction + classification + creative log |
| `VAULT_DIR` | Obsidian `03_Resources` path |
| `VAULT_ROOT` | Vault root (for `_Agent_Inbox` resolution) |
| `ARTIFACT_DIR` | Debug JSON/chunks/runs (must differ from vault) |
| `AGENT_INBOX_DIR` | Override stub directory |
| `CURSOR_SKILL_DIR` | Override skills root when no `--global`/`--project`/`--out` |
| `YT_SKILL_CLASSIFY_MODEL` | Classifier model (default Nemotron free) |
| `YT_SKILL_EXTRACT_MODEL` | Extraction model override (via llm options / env if set) |

## Container usage

```bash
docker build -t yt-skill:latest .

docker run --rm \
  --env-file .env \
  -e VAULT_DIR=/vault/03_Resources \
  -e VAULT_ROOT=/vault \
  -e ARTIFACT_DIR=/artifacts \
  -e AGENT_INBOX_DIR=/vault/99_System/_Agent_Inbox \
  -v "/path/to/vault:/vault:Z" \
  -v "$HOME/Projects/yt-parser/artifacts:/artifacts:Z" \
  yt-skill:latest \
  ingest content "https://youtube.com/watch?v=abc123" --overwrite --verbose
```

## Examples

```bash
# Obsidian — dynamic route or _Inbox
yt-skill ingest content "https://youtube.com/watch?v=AbJOa5SKMgk" --verbose

# Manual bucket
yt-skill ingest content "https://youtube.com/watch?v=..." --bucket AI_Engineering

# Content + skill, one extract
yt-skill ingest content "https://youtube.com/watch?v=..." --dual

# Skill — project staging (default)
yt-skill ingest skill "https://youtube.com/watch?v=QNEo_tl-nhw"

# Skill — promote to personal global pool
yt-skill ingest skill "https://youtube.com/watch?v=QNEo_tl-nhw" --global
```

## Extraction flow

Transcript (yt-dlp / whisper) → semantic chunks → `SkillModel v1` (OpenRouter or deterministic fallback) → renderer for the chosen path. Creative log is optional and speculative.

## Test

```bash
npm test
RUN_E2E=1 npm test
```
