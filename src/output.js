const fs = require("node:fs/promises");
const path = require("node:path");

class OutputError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "OutputError";
    this.code = code;
  }
}

function extractVideoId(urlValue) {
  try {
    const url = new URL(urlValue);
    if (url.hostname.includes("youtu.be")) {
      return url.pathname.split("/").filter(Boolean)[0] || "unknown-video";
    }
    return url.searchParams.get("v") || "unknown-video";
  } catch {
    return "unknown-video";
  }
}

function slugify(value) {
  return String(value || "untitled")
    .toLowerCase()
    .replace(/['"]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "untitled";
}

function timestampSlug(date = new Date()) {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z").replace(/[:]/g, "");
}

function buildOutputPlan(videoData, options = {}) {
  const vaultDir = path.resolve(options.vaultDir || options.cwd || process.cwd());
  const artifactsDir = path.resolve(options.artifactsDir || options.artifactsCwd || options.cwd || process.cwd());
  const videoId = extractVideoId(videoData.url);
  const published = videoData.published && videoData.published !== "Unknown"
    ? videoData.published
    : "unknown-date";
  const slug = slugify(videoData.title);
  const baseName = `${published}__${slug}__${videoId}`;
  const outputRoot = vaultDir;
  const artifactsRoot = artifactsDir;
  const markdownPath = options.out
    ? path.resolve(vaultDir, options.out)
    : path.join(outputRoot, `${baseName}.md`);
  const runDir = path.join(artifactsRoot, "runs", `${timestampSlug(options.now)}__${videoId}`);

  return {
    videoId,
    slug,
    baseName,
    markdownPath,
    modelPath: path.join(artifactsRoot, "models", `${videoId}.skill-model.json`),
    transcriptPath: path.join(artifactsRoot, "transcripts", `${videoId}.cleaned.txt`),
    chunksPath: path.join(artifactsRoot, "chunks", `${videoId}.chunks.json`),
    metadataPath: path.join(artifactsRoot, "metadata", `${videoId}.metadata.json`),
    runDir,
    runMarkdownPath: path.join(runDir, "skill.md"),
    runModelPath: path.join(runDir, "skill-model.json"),
    runTranscriptPath: path.join(runDir, "transcript.cleaned.txt"),
    runChunksPath: path.join(runDir, "chunks.json"),
    runMetadataPath: path.join(runDir, "metadata.json")
  };
}

async function pathExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function writeFileEnsured(filePath, content) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, "utf8");
}

function renderCleanTranscript(segments) {
  return segments
    .map((segment) => `[${segment.startSec}-${segment.endSec}] ${segment.text}`)
    .join("\n");
}

async function assertCanWritePrimaryOutput(markdownPath, overwrite) {
  if (!overwrite && await pathExists(markdownPath)) {
    throw new OutputError(
      `Output file already exists: ${markdownPath}. Pass --overwrite or choose a different --out path.`,
      "OUTPUT_EXISTS"
    );
  }
}

async function writeOutputBundle({ plan, markdown, skillModel, videoData, chunks, normalizedSegments, overwrite, artifacts }) {
  if (plan.markdownPath === "-") {
    process.stdout.write(markdown);
    return;
  }

  await assertCanWritePrimaryOutput(plan.markdownPath, overwrite);
  await writeFileEnsured(plan.markdownPath, markdown);

  if (!artifacts) {
    return;
  }

  const markdownDir = path.dirname(plan.markdownPath);
  const artifactsRoot = path.dirname(path.dirname(plan.modelPath));
  if (path.resolve(markdownDir).startsWith(path.resolve(artifactsRoot)) || path.resolve(artifactsRoot).startsWith(path.resolve(markdownDir))) {
    throw new OutputError("VAULT_DIR and ARTIFACT_DIR must be strictly separated paths.", "OUTPUT_PATH_CONFLICT");
  }

  const metadata = {
    title: videoData.title,
    channel: videoData.channel,
    url: videoData.url,
    durationSec: videoData.durationSec,
    published: videoData.published,
    videoId: plan.videoId
  };
  const modelJson = `${JSON.stringify(skillModel, null, 2)}\n`;
  const chunksJson = `${JSON.stringify(chunks, null, 2)}\n`;
  const metadataJson = `${JSON.stringify(metadata, null, 2)}\n`;
  const transcriptText = `${renderCleanTranscript(normalizedSegments)}\n`;

  await Promise.all([
    writeFileEnsured(plan.modelPath, modelJson),
    writeFileEnsured(plan.transcriptPath, transcriptText),
    writeFileEnsured(plan.chunksPath, chunksJson),
    writeFileEnsured(plan.metadataPath, metadataJson),
    writeFileEnsured(plan.runMarkdownPath, markdown),
    writeFileEnsured(plan.runModelPath, modelJson),
    writeFileEnsured(plan.runTranscriptPath, transcriptText),
    writeFileEnsured(plan.runChunksPath, chunksJson),
    writeFileEnsured(plan.runMetadataPath, metadataJson)
  ]);
}

module.exports = {
  OutputError,
  buildOutputPlan,
  extractVideoId,
  slugify,
  renderCleanTranscript,
  writeOutputBundle
};
