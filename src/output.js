const fs = require("node:fs/promises");
const path = require("node:path");

class OutputError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "OutputError";
    this.code = code;
  }
}

const INDEX_BEGIN = "%% BEGIN YOUTUBE INGEST %%";
const INDEX_END = "%% END YOUTUBE INGEST %%";

// Path prefixes that place the video id in the next segment. A bare first
// segment is NOT an id — /feed/subscriptions and /@channel must not be
// mistaken for one.
const ID_PATH_PREFIXES = new Set(["shorts", "embed", "live", "v"]);

/**
 * Strict parse: the canonical video id, or null when the URL does not name a
 * video. All surface forms of the same video must yield one id, because this
 * value is the dedupe key and the note filename.
 */
function parseVideoId(urlValue) {
  let url;
  try {
    url = new URL(urlValue);
  } catch {
    return null;
  }

  const segments = url.pathname.split("/").filter(Boolean);

  // youtu.be/<id> — the id is the whole path, share tags ride in the query.
  if (url.hostname === "youtu.be" || url.hostname.endsWith(".youtu.be")) {
    return segments[0] || null;
  }

  // /shorts/<id>, /embed/<id>, /live/<id>, /v/<id>
  if (segments.length >= 2 && ID_PATH_PREFIXES.has(segments[0].toLowerCase())) {
    return segments[1] || null;
  }

  // /watch?v=<id>, ignoring list / t / si and any other companion params.
  return url.searchParams.get("v") || null;
}

/**
 * Back-compatible wrapper. Callers that render a filename still receive a
 * string; a null parse degrades to a sentinel rather than throwing.
 *
 * Known residual: two different unparseable URLs both yield "unknown-video",
 * so they collide on the dedupe key. isYouTubeUrl() rejects non-YouTube hosts
 * before this is reached, which makes the case narrow but not impossible
 * (e.g. youtube.com/@channel). Prefer parseVideoId() in new code.
 */
function extractVideoId(urlValue) {
  return parseVideoId(urlValue) || "unknown-video";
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

function buildObsidianPlan(videoData, classification, options = {}) {
  const vaultDir = path.resolve(options.vaultDir || process.cwd());
  const artifactsDir = path.resolve(options.artifactsDir || options.cwd || process.cwd());
  const videoId = extractVideoId(videoData.url);
  const published = videoData.published && videoData.published !== "Unknown"
    ? videoData.published
    : "unknown-date";
  const slug = slugify(videoData.title);
  const baseName = `${published}__${slug}__${videoId}`;
  const bucket = classification.bucket || "_Inbox";
  const markdownPath = path.join(vaultDir, bucket, `${baseName}.md`);
  const indexPath = path.join(vaultDir, bucket, "_index.md");
  const runDir = path.join(artifactsDir, "runs", `${timestampSlug(options.now)}__${videoId}`);

  return {
    videoId,
    slug,
    baseName,
    bucket,
    vaultDir,
    markdownPath,
    indexPath,
    modelPath: path.join(artifactsDir, "models", `${videoId}.skill-model.json`),
    transcriptPath: path.join(artifactsDir, "transcripts", `${videoId}.cleaned.txt`),
    chunksPath: path.join(artifactsDir, "chunks", `${videoId}.chunks.json`),
    metadataPath: path.join(artifactsDir, "metadata", `${videoId}.metadata.json`),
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

async function findExistingByVideoId(vaultDir, videoId) {
  const matches = [];
  async function walk(dir) {
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".")) {
          continue;
        }
        await walk(full);
        continue;
      }
      if (!entry.name.endsWith(".md") || entry.name === "_index.md") {
        continue;
      }
      if (entry.name.includes(`__${videoId}.md`) || entry.name.includes(`__${videoId}__`)) {
        matches.push(full);
        continue;
      }
      try {
        const content = await fs.readFile(full, "utf8");
        if (content.includes(`video_id: ${videoId}`) || content.includes(`video_id: "${videoId}"`)) {
          matches.push(full);
        }
      } catch {
        // ignore unreadable
      }
    }
  }
  await walk(vaultDir);
  return matches;
}

/**
 * Append a wikilink inside %% BEGIN/END YOUTUBE INGEST %% delimiters only.
 */
function appendDelimitedIndexEntry(existingContent, entryLine) {
  const beginIdx = existingContent.indexOf(INDEX_BEGIN);
  const endIdx = existingContent.indexOf(INDEX_END);

  if (beginIdx !== -1 && endIdx !== -1 && endIdx > beginIdx) {
    const before = existingContent.slice(0, beginIdx + INDEX_BEGIN.length);
    const block = existingContent.slice(beginIdx + INDEX_BEGIN.length, endIdx);
    const after = existingContent.slice(endIdx);
    if (block.includes(entryLine.trim()) || block.includes(entryLine)) {
      return existingContent;
    }
    const trimmedBlock = block.replace(/^\n+/, "").replace(/\n+$/, "");
    const nextBlock = trimmedBlock
      ? `\n${trimmedBlock}\n${entryLine}\n`
      : `\n${entryLine}\n`;
    return `${before}${nextBlock}${after}`;
  }

  const suffix = [
    "",
    INDEX_BEGIN,
    entryLine,
    INDEX_END,
    ""
  ].join("\n");

  if (!existingContent || !existingContent.trim()) {
    return [
      "---",
      "type: index",
      "---",
      "",
      "# Index",
      "",
      INDEX_BEGIN,
      entryLine,
      INDEX_END,
      ""
    ].join("\n");
  }

  return `${existingContent.replace(/\s*$/, "")}\n${suffix}`;
}

async function updateBucketIndex(indexPath, { baseName, title }, options = {}) {
  if (options.skipIndex) {
    return null;
  }
  const entryLine = `- [[${baseName}|${title}]]`;
  let existing = "";
  if (await pathExists(indexPath)) {
    existing = await fs.readFile(indexPath, "utf8");
  } else if (!options.createIndexIfMissing) {
    return null;
  }
  const next = appendDelimitedIndexEntry(existing, entryLine);
  if (next === existing) {
    return indexPath;
  }
  await writeFileEnsured(indexPath, next);
  return indexPath;
}

async function writeArtifacts({ plan, markdown, skillModel, videoData, chunks, normalizedSegments }) {
  const markdownDir = path.dirname(plan.markdownPath);
  const artifactsRoot = path.dirname(path.dirname(plan.modelPath));
  if (
    path.resolve(markdownDir).startsWith(path.resolve(artifactsRoot))
    || path.resolve(artifactsRoot).startsWith(path.resolve(markdownDir))
  ) {
    throw new OutputError("VAULT_DIR and ARTIFACT_DIR must be strictly separated paths.", "OUTPUT_PATH_CONFLICT");
  }

  const metadata = {
    title: videoData.title,
    channel: videoData.channel,
    url: videoData.url,
    durationSec: videoData.durationSec,
    published: videoData.published,
    videoId: plan.videoId,
    bucket: plan.bucket || null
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

async function writeOutputBundle({ plan, markdown, skillModel, videoData, chunks, normalizedSegments, overwrite, artifacts }) {
  if (plan.markdownPath === "-") {
    process.stdout.write(markdown);
    return { markdownPath: "-" };
  }

  await assertCanWritePrimaryOutput(plan.markdownPath, overwrite);
  await writeFileEnsured(plan.markdownPath, markdown);

  if (artifacts) {
    await writeArtifacts({ plan, markdown, skillModel, videoData, chunks, normalizedSegments });
  }

  return { markdownPath: plan.markdownPath, runDir: plan.runDir };
}

async function writeObsidianBundle({
  plan,
  markdown,
  skillModel,
  videoData,
  chunks,
  normalizedSegments,
  classification,
  overwrite,
  artifacts,
  updateIndex = true
}) {
  if (!overwrite) {
    const existing = await findExistingByVideoId(plan.vaultDir, plan.videoId);
    const other = existing.filter((filePath) => path.resolve(filePath) !== path.resolve(plan.markdownPath));
    if (other.length > 0) {
      throw new OutputError(
        `Video ${plan.videoId} already ingested at ${other[0]}. Pass --overwrite to replace.`,
        "OUTPUT_EXISTS"
      );
    }
  }

  await assertCanWritePrimaryOutput(plan.markdownPath, overwrite);
  await writeFileEnsured(plan.markdownPath, markdown);

  let indexPath = null;
  if (updateIndex && classification && !classification.usedInbox && plan.bucket !== "_Inbox") {
    indexPath = await updateBucketIndex(plan.indexPath, {
      baseName: plan.baseName,
      title: skillModel.title
    }, { createIndexIfMissing: true });
  }

  if (artifacts) {
    await writeArtifacts({ plan, markdown, skillModel, videoData, chunks, normalizedSegments });
  }

  return {
    markdownPath: plan.markdownPath,
    indexPath,
    bucket: plan.bucket,
    runDir: plan.runDir
  };
}

async function writeSkillBundle({
  skillPaths,
  skillMarkdown,
  referenceMarkdown,
  overwrite,
  writeReference = true
}) {
  await fs.mkdir(skillPaths.baseDir, { recursive: true });
  await assertCanWritePrimaryOutput(skillPaths.skillPath, overwrite);
  await writeFileEnsured(skillPaths.skillPath, skillMarkdown);
  if (writeReference && referenceMarkdown) {
    await writeFileEnsured(skillPaths.referencePath, referenceMarkdown);
  }
  return {
    skillPath: skillPaths.skillPath,
    referencePath: writeReference ? skillPaths.referencePath : null,
    skillDir: skillPaths.skillDir
  };
}

module.exports = {
  OutputError,
  buildOutputPlan,
  buildObsidianPlan,
  extractVideoId,
  parseVideoId,
  slugify,
  renderCleanTranscript,
  writeOutputBundle,
  writeObsidianBundle,
  writeSkillBundle,
  writeFileEnsured,
  appendDelimitedIndexEntry,
  updateBucketIndex,
  findExistingByVideoId,
  INDEX_BEGIN,
  INDEX_END,
  pathExists
};
