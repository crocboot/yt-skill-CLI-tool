#!/usr/bin/env node
const { getVideoData, TranscriptError } = require("./transcript");
const { createSemanticChunks, normalizeTranscriptSegments, parseVideoToSkillModel } = require("./parser");
const { renderMarkdown } = require("./markdown");
const { generateCreativeLog, generateSkillModel } = require("./llm");
const { buildOutputPlan, OutputError, writeOutputBundle } = require("./output");

async function resolveVaultDir() {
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
  console.log(`yt-skill <url> [--out file] [--lang en] [--verbose] [--audio-only]

Convert a YouTube tutorial into structured markdown skill output.

Options:
  --out <file>      Output markdown file path
  --lang <code>     Transcript/transcription language (default: en)
  --verbose         Enable verbose logs
  --audio-only      Skip caption attempt and force audio fallback
  --overwrite       Replace existing output file
  --no-artifacts    Only write markdown, skip JSON/transcript/run artifacts
  --no-creative-log Disable inferred creative appendix
  --help            Show this help
`);
}

function parseArgs(argv) {
  const options = {
    out: "",
    lang: "en",
    verbose: false,
    audioOnly: false,
    creativeLog: true,
    overwrite: false,
    artifacts: true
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
    if (arg === "--overwrite") {
      options.overwrite = true;
      continue;
    }
    if (arg === "--no-artifacts") {
      options.artifacts = false;
      continue;
    }
    positional.push(arg);
  }

  return {
    options,
    url: positional[0]
  };
}

function toUserMessage(error) {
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

async function main() {
  const { options, url } = parseArgs(process.argv.slice(2));
  if (options.help || !url) {
    printHelp();
    process.exit(options.help ? 0 : 1);
  }

  const logger = (message) => {
    if (options.verbose) {
      process.stderr.write(`[yt-skill] ${message}\n`);
    }
  };

  try {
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
        logger("Generating creative log with OpenRouter free router...");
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
    logger("Rendering markdown...");
    const markdown = renderMarkdown(skillModel);
    const vaultDir = await resolveVaultDir();
    const artifactsDir = await resolveArtifactsDir(vaultDir);
    const outputPlan = buildOutputPlan(videoData, {
      out: options.out,
      vaultDir,
      artifactsDir
    });
    await writeOutputBundle({
      plan: outputPlan,
      markdown,
      skillModel,
      videoData,
      chunks,
      normalizedSegments,
      overwrite: options.overwrite,
      artifacts: options.artifacts
    });
    logger(`Markdown written to ${outputPlan.markdownPath}`);
    if (options.artifacts) {
      logger(`Artifacts written under ${outputPlan.runDir}`);
    }
    logger("Done.");
  } catch (error) {
    process.stderr.write(`${toUserMessage(error)}\n`);
    process.exit(1);
  }
}

main();
