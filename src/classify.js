const fs = require("node:fs/promises");
const path = require("node:path");
const { requestOpenRouter, extractJsonObject } = require("./llm");

const CONFIDENCE_THRESHOLD = 0.6;
const DEFAULT_CLASSIFY_MODEL = "nvidia/nemotron-3-super-120b-a12b:free";
const SKIP_DIR_NAMES = new Set([
  "_inbox",
  "docs",
  "excalidraw",
  "node_modules",
  ".git",
  ".obsidian"
]);

async function pathExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function normalizeBucket(value) {
  return String(value || "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .trim();
}

/**
 * Recursively discover content-bucket folders under vaultDir (03_Resources).
 * Prefer folders with _index.md; skip _Inbox, Docs, Excalidraw, hidden dirs.
 */
async function discoverBuckets(vaultDir, options = {}) {
  const root = path.resolve(vaultDir);
  if (!(await pathExists(root))) {
    return [];
  }

  const maxDepth = options.maxDepth ?? 3;
  const buckets = new Set();

  async function walk(dir, relative, depth) {
    if (depth > maxDepth) {
      return;
    }
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    const hasIndex = entries.some((entry) => entry.isFile() && entry.name === "_index.md");
    const subdirs = entries.filter((entry) => {
      if (!entry.isDirectory()) {
        return false;
      }
      if (entry.name.startsWith(".")) {
        return false;
      }
      if (SKIP_DIR_NAMES.has(entry.name.toLowerCase())) {
        return false;
      }
      return true;
    });

    if (relative) {
      const baseName = path.basename(relative);
      if (baseName.toLowerCase() === "docs") {
        return;
      }
      // Leaf or index-bearing folder is a valid bucket
      if (hasIndex || subdirs.length === 0) {
        buckets.add(relative.replace(/\\/g, "/"));
      }
      // Also allow non-leaf domain folders that have content (e.g. AI_Engineering, Homelab)
      if (hasIndex && subdirs.length > 0) {
        buckets.add(relative.replace(/\\/g, "/"));
      }
    }

    for (const entry of subdirs) {
      const childRel = relative ? `${relative}/${entry.name}` : entry.name;
      await walk(path.join(dir, entry.name), childRel, depth + 1);
    }

    // Top-level folders without _index but with markdown files still count
    if (relative && !buckets.has(relative.replace(/\\/g, "/"))) {
      const hasMarkdown = entries.some(
        (entry) => entry.isFile() && entry.name.endsWith(".md") && entry.name !== "index.md"
      );
      if (hasMarkdown) {
        buckets.add(relative.replace(/\\/g, "/"));
      }
    }
  }

  await walk(root, "", 0);

  // Always allow YouTube_Skills as a soft landing if present
  const youtubeSkills = path.join(root, "YouTube_Skills");
  if (await pathExists(youtubeSkills)) {
    buckets.add("YouTube_Skills");
  }

  return [...buckets].sort();
}

function buildClassifyPrompt(videoData, skillModel, buckets) {
  const topics = (skillModel.segments || [])
    .slice(0, 3)
    .map((segment) => segment.topic)
    .filter(Boolean);
  const summary = (skillModel.summary || []).slice(0, 5);

  return [
    "You classify a YouTube tutorial into one vault folder bucket.",
    "Return valid JSON only. No markdown.",
    "JSON shape: { \"bucket\": string, \"confidence\": number, \"tags\": string[], \"rationale\": string }",
    "bucket MUST be exactly one of the allowed paths listed below.",
    "confidence is 0.0 to 1.0.",
    "tags should be short lowercase topic labels (no spaces; use hyphens).",
    "",
    `Video title: ${videoData.title}`,
    `Channel: ${videoData.channel}`,
    "",
    "Summary:",
    ...summary.map((item) => `- ${item}`),
    "",
    "Top topics:",
    ...topics.map((topic) => `- ${topic}`),
    "",
    "Allowed buckets:",
    ...buckets.map((bucket) => `- ${bucket}`)
  ].join("\n");
}

function parseClassifyJson(content, buckets) {
  const parsed = extractJsonObject(content);
  const bucket = normalizeBucket(parsed.bucket);
  const confidence = Number(parsed.confidence);
  const tags = Array.isArray(parsed.tags)
    ? parsed.tags.map((tag) => String(tag).toLowerCase().replace(/\s+/g, "-")).filter(Boolean)
    : [];
  const rationale = parsed.rationale ? String(parsed.rationale) : "";

  if (!bucket || !buckets.includes(bucket)) {
    throw new Error(`Classifier returned invalid bucket: ${bucket || "(empty)"}`);
  }
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    throw new Error("Classifier returned invalid confidence.");
  }

  return { bucket, confidence, tags, rationale };
}

function inboxResult(partial = {}) {
  return {
    bucket: "_Inbox",
    confidence: partial.confidence ?? 0,
    tags: Array.isArray(partial.tags) ? partial.tags : ["youtube", "needs-review"],
    rationale: partial.rationale || "",
    status: "needs-review",
    classifyError: partial.classifyError || null,
    usedInbox: true
  };
}

/**
 * Classify into a discovered vault bucket, or fall back to _Inbox.
 */
async function classifyBucket(videoData, skillModel, vaultDir, options = {}) {
  const buckets = options.buckets || await discoverBuckets(vaultDir, options);
  const manualBucket = options.bucket ? normalizeBucket(options.bucket) : "";

  if (manualBucket) {
    if (manualBucket === "_Inbox" || buckets.includes(manualBucket)) {
      return {
        bucket: manualBucket,
        confidence: 1,
        tags: ["youtube", ...(options.tags || [])],
        rationale: "Manual --bucket override",
        status: manualBucket === "_Inbox" ? "needs-review" : "classified",
        classifyError: null,
        usedInbox: manualBucket === "_Inbox"
      };
    }
    return inboxResult({
      tags: ["youtube"],
      classifyError: `Manual bucket not found in vault: ${manualBucket}`,
      rationale: `Requested bucket "${manualBucket}" is not among discovered folders.`
    });
  }

  if (buckets.length === 0) {
    return inboxResult({
      classifyError: "No vault buckets discovered",
      rationale: "Vault directory has no discoverable content folders."
    });
  }

  const classifyModel = options.model
    || process.env.YT_SKILL_CLASSIFY_MODEL
    || DEFAULT_CLASSIFY_MODEL;

  try {
    const prompt = buildClassifyPrompt(videoData, skillModel, buckets);
    const content = await requestOpenRouter(prompt, {
      ...options,
      model: classifyModel,
      temperature: 0.1,
      maxTokens: 800
    });

    if (!content) {
      return inboxResult({
        classifyError: "No OPENROUTER_API_KEY or empty classify response",
        rationale: "Classifier skipped; filing to _Inbox for review."
      });
    }

    const parsed = parseClassifyJson(content, buckets);
    if (parsed.confidence < CONFIDENCE_THRESHOLD) {
      return inboxResult({
        ...parsed,
        tags: ["youtube", ...parsed.tags],
        classifyError: `Low confidence (${parsed.confidence})`,
        rationale: parsed.rationale
      });
    }

    return {
      ...parsed,
      tags: ["youtube", ...parsed.tags.filter((tag) => tag !== "youtube")],
      status: "classified",
      classifyError: null,
      usedInbox: false
    };
  } catch (error) {
    return inboxResult({
      classifyError: error.message,
      rationale: "Classifier failed; filing to _Inbox for review."
    });
  }
}

module.exports = {
  CONFIDENCE_THRESHOLD,
  DEFAULT_CLASSIFY_MODEL,
  discoverBuckets,
  classifyBucket,
  normalizeBucket,
  parseClassifyJson,
  buildClassifyPrompt,
  inboxResult
};
