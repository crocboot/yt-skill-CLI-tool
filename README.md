# yt-skill

Convert YouTube tutorials into structured markdown skill files.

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

## Container Usage

Build the image:

```bash
docker build -t yt-skill:latest .
```

Run the CLI in a container and write output to the host:

```bash
docker run --rm \
  -e OPENROUTER_API_KEY="${OPENROUTER_API_KEY}" \
  -v "$(pwd):/work" \
  yt-skill:latest \
  "https://youtube.com/watch?v=abc123" --out /work/skill.md --verbose
```

Using Docker Compose:

```bash
docker compose run --rm yt-skill \
  "https://youtube.com/watch?v=abc123" --out /work/skill.md --verbose
```

## Usage

```bash
yt-skill <url> [--out file] [--lang en] [--verbose] [--audio-only]
```

To enable creative augmentation, set:

```bash
export OPENROUTER_API_KEY="your_key_here"
```

When present, the CLI appends `## 🧠 Creative Log (Inferred)` to the output markdown. This section includes model-inferred ideas and synthesis while preserving the grounded core schema. Use `--no-creative-log` to disable it.

By default, outputs are written to `output/skills/<published>__<slug-title>__<video-id>.md`. The CLI refuses to replace an existing markdown file unless `--overwrite` is passed. It also writes debugging artifacts to `output/models`, `output/transcripts`, `output/chunks`, `output/metadata`, and timestamped `output/runs` folders. Use `--no-artifacts` to write only markdown.

For vault-first setups, set:

- `VAULT_DIR` to your vault mount path (final markdown only)
- `ARTIFACT_DIR` to a separate non-vault path (raw JSON/chunks/transcript)

Example with Podman rootless keep-id:

```bash
podman run --rm \
  --userns=keep-id \
  --user "$(id -u):$(id -g)" \
  --env-file .env \
  -e VAULT_DIR=/vault/Skills/YouTube \
  -e ARTIFACT_DIR=/artifacts \
  -v "/path/to/obsidian-vault:/vault:Z" \
  -v "$HOME/Projects/yt-parser/artifacts:/artifacts:Z" \
  localhost/yt-skill:latest \
  "https://youtube.com/watch?v=abc123" --overwrite --verbose
```

## Extraction Flow

The CLI normalizes raw subtitle cues before parsing. It collapses overlapping captions, removes filler markers, builds semantic word-window chunks, and extracts a validated `SkillModel v1` JSON object before rendering markdown. If `OPENROUTER_API_KEY` is available, OpenRouter performs schema-constrained extraction with instructions to ignore greetings, sponsorships, repetition, and non-technical filler. If the LLM is unavailable or invalid, the deterministic semantic parser is used as fallback.

### Examples

```bash
yt-skill "https://youtube.com/watch?v=abc123"
yt-skill "https://youtube.com/watch?v=abc123" --out skill.md
yt-skill "https://youtube.com/watch?v=abc123" --overwrite
yt-skill "https://youtube.com/watch?v=abc123" --lang es --verbose
```

## Output Schema

The generated markdown follows this exact structure:

```md
# [Title] — [Channel]

## 📱 Source
URL: [link] | Duration: [MM:SS] | Published: [date]

## 🎯 Summary
- Bullet 1
- Bullet 2

## 📋 Segments
### [00:00–02:14] Topic
**Explained**: 
**Why matters**: 
**Workflow**:
1. Step 1
**Capability Uplift**: Now you can...
**Tools**: `cmd --flag`

## 🔧 Key Workflows
1. Complete workflow

## 🛠️ Tools
| Tool | Command | Purpose |
|------|---------|---------|

## 🚀 Action Items
- [ ] Task 1
```

## Test

```bash
npm test
```

Optional e2e mode:

```bash
RUN_E2E=1 npm test
```

