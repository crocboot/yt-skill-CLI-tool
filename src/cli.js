#!/usr/bin/env node
const fs = require("node:fs/promises");
const path = require("node:path");
const { getVideoData, TranscriptError } = require("./transcript");
const { createSemanticChunks, normalizeTranscriptSegments, parseVideoToSkillModel } = require("./parser");
const { generateCreativeLog, generateSkillModel } = require("./llm");
const { classifyBucket } = require("./classify");
const { renderObsidianNote } = require("./renderers/obsidian");
const { renderSkillMd, renderSkillReference } = require("./renderers/skill");
const { resolveSkillWritePaths } = require("./skill-path");
const { writeInboxStub } = require("./inbox-stub");
const { assertPreflight, PreflightError } = require("./preflight");
const { resolveSkillBaseDir } = require("./skill-path");
const {
  buildObsidianPlan,
  buildOutputPlan,
  OutputError,
  writeObsidianBundle,
  writeOutputBundle,
  writeSkillBundle
} = require("./output");

async function resolveVaultDir(cliVault) {
  if (cliVault) {
    return path.resolve(cliVault);
  }
  if (process.env.VAULT_DIR) {
    return process.env.VAULT_DIR;
  }
  if (process.env.YT_SKILL_OUTPUT_DIR) {
    return process.env.YT_SKILL_OUTPUT_DIR;
  }
  const mountedWorkDir = "/work";
  try {
    await fs.access(mountedWorkDir, fs.constants.W_OK);
    return mountedWorkDir;
  } catch {
    return process.cwd();
  }
}

async function resolveArtifactsDir(vaultDir) {
  if (process.env.ARTIFACT_DIR) {
    return process.env.ARTIFACT_DIR;
  }
  if (process.env.YT_SKILL_ARTIFACTS_DIR) {
    return process.env.YT_SKILL_ARTIFACTS_DIR;
  }
  const mountedArtifactsDir = "/artifacts";
  try {
    await fs.access(mountedArtifactsDir, fs.constants.W_OK);
    return mountedArtifactsDir;
  } catch {
    return vaultDir;
  }
}

function printHelp() {
  console.log(`yt-skill ingest content <url> [options]
yt-skill ingest skill <url> [options]
yt-skill <url> [options]   # deprecated: same as ingest content

Convert a YouTube tutorial into Obsidian vault notes and/or Cursor agent skills.

Commands:
  ingest content    Write Obsidian note with YAML frontmatter (dynamic bucket routing)
  ingest skill      Write Cursor SKILL.md (project-local by default)

Content options:
  --bucket <path>   Override classifier bucket (relative to vault)
  --vault <dir>     Vault 03_Resources directory (or VAULT_DIR)
  --dual            Also write Cursor skill after content ingest
  --overwrite       Replace existing output

Skill options:
  --project         Write to {gitRoot}/.cursor/skills/ (default)
  --global          Promote to ~/.cursor/skills/
  --out <dir>       Explicit skills root directory
  --creative-log    Include creative log in skill output (off by default for skills)
  --overwrite       Replace existing SKILL.md

Shared options:
  --lang <code>     Transcript language (default: en)
  --verbose         Enable verbose logs
  --audio-only      Skip captions; force whisper
  --no-artifacts    Skip JSON/transcript/run artifacts
  --no-creative-log Disable creative appendix on content path (default on for content)
  --help            Show this help

Env:
  VAULT_DIR, VAULT_ROOT, ARTIFACT_DIR, AGENT_INBOX_DIR, CURSOR_SKILL_DIR
  OPENROUTER_API_KEY, YT_SKILL_CLASSIFY_MODEL, YT_SKILL_EXTRACT_MODEL
`);
}

function parseArgs(argv) {
  const options = {
    out: "",
    lang: "en",
    verbose: false,
    audioOnly: false,
    creativeLog: null,
    overwrite: false,
    artifacts: true,
    dual: false,
    global: false,
    project: false,
    bucket: "",
    vault: "",
    help: false,
    command: null,
    deprecatedBare: false
  };
  const positional = [];

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--out") {
      options.out = argv[index + 1] || "";
      index += 1;
      continue;
    }
    if (arg === "--lang") {
      options.lang = argv[index + 1] || "en";
      index += 1;
      continue;
    }
    if (arg === "--bucket") {
      options.bucket = argv[index + 1] || "";
      index += 1;
      continue;
    }
    if (arg === "--vault") {
      options.vault = argv[index + 1] || "";
      index += 1;
      continue;
    }
    if (arg === "--verbose") {
      options.verbose = true;
      continue;
    }
    if (arg === "--audio-only") {
      options.audioOnly = true;
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--no-creative-log") {
      options.creativeLog = false;
      continue;
    }
    if (arg === "--creative-log") {
      options.creativeLog = true;
      continue;
    }
    if (arg === "--overwrite") {
      options.overwrite = true;
      continue;
    }
    if (arg === "--no-artifacts") {
      options.artifacts = false;
      continue;
    }
    if (arg === "--dual") {
      options.dual = true;
      continue;
    }
    if (arg === "--global") {
      options.global = true;
      continue;
    }
    if (arg === "--project") {
      options.project = true;
      continue;
    }
    positional.push(arg);
  }

  let url = "";
  if (positional[0] === "ingest" && (positional[1] === "content" || positional[1] === "skill")) {
    options.command = positional[1];
    url = positional[2] || "";
  } else if (positional[0]) {
    options.command = "content";
    options.deprecatedBare = true;
    url = positional[0];
  }

  if (options.creativeLog === null) {
    options.creativeLog = options.command === "skill" ? false : true;
  }

  return { options, url };
}

function toUserMessage(error) {
  if (error instanceof PreflightError) {
    return `Preflight failed. ${error.message}`;
  }
  if (error instanceof OutputError) {
    return error.message;
  }
  if (error instanceof TranscriptError) {
    if (error.code === "INVALID_URL") {
      return "Invalid URL. Provide a YouTube watch URL.";
    }
    if (error.code === "VIDEO_UNAVAILABLE") {
      return "The video is private or unavailable.";
    }
    if (error.code === "MISSING_DEPENDENCY") {
      return "Missing dependency detected. Ensure yt-dlp, ffmpeg, and whisper are installed.";
    }
    return `Transcript error: ${error.message}`;
  }
  return `Unexpected error: ${error.message}`;
}

async function runPipeline(url, options, logger) {
  logger("Extracting transcript data...");
  const videoData = await getVideoData(url, {
    lang: options.lang,
    audioOnly: options.audioOnly,
    verbose: options.verbose,
    logger
  });
  const normalizedSegments = normalizeTranscriptSegments(videoData.transcriptSegments || []);
  const chunks = createSemanticChunks(videoData.transcriptSegments || []);
  logger("Parsing transcript into skill model...");
  let skillModel = null;
  try {
    logger("Trying OpenRouter structured extraction...");
    skillModel = await generateSkillModel(videoData);
    if (skillModel) {
      logger("OpenRouter structured extraction succeeded.");
    } else {
      logger("OpenRouter extraction skipped (no OPENROUTER_API_KEY found).");
    }
  } catch (error) {
    logger(`OpenRouter extraction failed: ${error.message}`);
  }
  if (!skillModel) {
    logger("Using deterministic semantic parser fallback...");
    skillModel = parseVideoToSkillModel(videoData);
  }
  if (options.creativeLog) {
    try {
      logger("Generating creative log with OpenRouter...");
      const creativeLog = await generateCreativeLog(videoData, skillModel);
      if (creativeLog) {
        skillModel.creativeLog = creativeLog;
        logger("Creative log appended.");
      } else {
        logger("Creative log skipped (no OPENROUTER_API_KEY found).");
      }
    } catch (error) {
      logger(`Creative log generation failed: ${error.message}`);
    }
  }
  return { videoData, skillModel, chunks, normalizedSegments };
}

async function writeContentPath({ pipeline, options, vaultDir, artifactsDir, logger }) {
  const { videoData, skillModel, chunks, normalizedSegments } = pipeline;
  logger("Classifying vault bucket...");
  const classification = await classifyBucket(videoData, skillModel, vaultDir, {
    bucket: options.bucket
  });
  if (classification.usedInbox) {
    logger(`Filing to _Inbox (${classification.classifyError || "needs review"}).`);
  } else {
    logger(`Classified to ${classification.bucket} (confidence ${classification.confidence}).`);
  }

  const markdown = renderObsidianNote(skillModel, classification);
  const plan = buildObsidianPlan(videoData, classification, {
    vaultDir,
    artifactsDir
  });

  // Artifacts require separation from vault; if same dir, skip artifacts unless ARTIFACT_DIR set
  let artifacts = options.artifacts;
  if (artifacts && path.resolve(vaultDir) === path.resolve(artifactsDir)) {
    logger("ARTIFACT_DIR not separated from vault; skipping artifacts.");
    artifacts = false;
  }

  const result = await writeObsidianBundle({
    plan,
    markdown,
    skillModel,
    videoData,
    chunks,
    normalizedSegments,
    classification,
    overwrite: options.overwrite,
    artifacts
  });
  logger(`Markdown written to ${result.markdownPath}`);
  return { ...result, classification, skillModel, videoData };
}

async function writeSkillPath({ pipeline, options, logger }) {
  const { videoData, skillModel } = pipeline;
  const skillPaths = await resolveSkillWritePaths(videoData, {
    out: options.out,
    global: options.global,
    project: options.project
  });
  const skillMarkdown = renderSkillMd(skillModel, {
    includeCreativeLog: Boolean(options.creativeLog)
  });
  const referenceMarkdown = renderSkillReference(skillModel);
  const result = await writeSkillBundle({
    skillPaths,
    skillMarkdown,
    referenceMarkdown,
    overwrite: options.overwrite,
    writeReference: true
  });
  logger(`Skill written to ${result.skillPath}`);
  return { ...result, skillModel, videoData };
}

async function main() {
  const { options, url } = parseArgs(process.argv.slice(2));
  if (options.help || !url || !options.command) {
    printHelp();
    process.exit(options.help ? 0 : 1);
  }

  const logger = (message) => {
    if (options.verbose) {
      process.stderr.write(`[yt-skill] ${message}\n`);
    }
  };

  try {
    if (options.deprecatedBare) {
      process.stderr.write("[yt-skill] Warning: bare `yt-skill <url>` is deprecated; use `yt-skill ingest content <url>`.\n");
    }

    // Preflight runs before the pipeline so a misconfigured invocation fails
    // without first spending a transcript fetch and an LLM call.
    const skillBaseDir = await resolveSkillBaseDir({
      out: options.out,
      global: options.global,
      project: options.project
    });
    const { config } = await assertPreflight(options.command, options, {
      skillDir: skillBaseDir
    });

    const pipeline = await runPipeline(url, options, logger);
    const vaultDir = config.vaultDir || await resolveVaultDir(options.vault);
    const artifactsDir = config.artifactDir || await resolveArtifactsDir(vaultDir);

    let contentResult = null;
    let skillResult = null;

    if (options.command === "content") {
      contentResult = await writeContentPath({
        pipeline,
        options,
        vaultDir,
        artifactsDir,
        logger
      });
      if (options.dual) {
        const skillOptions = {
          ...options,
          out: "",
          creativeLog: options.creativeLog === true
        };
        skillResult = await writeSkillPath({
          pipeline,
          options: skillOptions,
          logger
        });
      }
    } else if (options.command === "skill") {
      skillResult = await writeSkillPath({ pipeline, options, logger });
    }

    const locations = {
      vaultPath: contentResult?.markdownPath || null,
      skillPath: skillResult?.skillPath || null
    };
    const classification = contentResult?.classification || { tags: ["youtube"] };
    const stubPath = await writeInboxStub({
      skillModel: pipeline.skillModel,
      classification,
      locations,
      options: {
        vaultRoot: process.env.VAULT_ROOT || undefined
      }
    });
    if (stubPath) {
      logger(`Agent inbox stub written to ${stubPath}`);
    } else {
      logger("Agent inbox stub skipped (set AGENT_INBOX_DIR or VAULT_ROOT).");
    }

    logger("Done.");
  } catch (error) {
    process.stderr.write(`${toUserMessage(error)}\n`);
    process.exit(1);
  }
}

module.exports = {
  parseArgs,
  runPipeline,
  resolveVaultDir,
  resolveArtifactsDir,
  printHelp
};

if (require.main === module) {
  main();
}
