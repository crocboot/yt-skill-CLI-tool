const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  buildOutputPlan,
  buildObsidianPlan,
  extractVideoId,
  slugify,
  writeOutputBundle,
  writeObsidianBundle,
  writeSkillBundle,
  appendDelimitedIndexEntry,
  INDEX_BEGIN,
  INDEX_END
} = require("../src/output");

test("extractVideoId supports watch and short URLs", () => {
  assert.equal(extractVideoId("https://www.youtube.com/watch?v=abc123"), "abc123");
  assert.equal(extractVideoId("https://youtu.be/xyz789"), "xyz789");
});

test("slugify creates filesystem-safe slugs", () => {
  assert.equal(slugify("Software Fundamentals Matter More Than Ever!"), "software-fundamentals-matter-more-than-ever");
});

test("buildOutputPlan creates stable default skill paths", () => {
  const plan = buildOutputPlan({
    title: "Software Fundamentals Matter More Than Ever!",
    url: "https://www.youtube.com/watch?v=v4F1gFy-hqg",
    published: "2026-04-23"
  }, {
    vaultDir: "/tmp/vault",
    artifactsDir: "/tmp/artifacts",
    now: new Date("2026-04-27T12:00:00Z")
  });

  assert.equal(
    plan.markdownPath,
    "/tmp/vault/2026-04-23__software-fundamentals-matter-more-than-ever__v4F1gFy-hqg.md"
  );
  assert.equal(
    plan.modelPath,
    "/tmp/artifacts/models/v4F1gFy-hqg.skill-model.json"
  );
  assert.equal(plan.videoId, "v4F1gFy-hqg");
  assert.ok(plan.runDir.includes("2026-04-27T120000Z__v4F1gFy-hqg"));
});

test("buildObsidianPlan nests under bucket", () => {
  const plan = buildObsidianPlan({
    title: "SIEM Lab",
    url: "https://www.youtube.com/watch?v=abc123",
    published: "2026-07-29"
  }, { bucket: "Infosec/Blue-Team" }, {
    vaultDir: "/tmp/vault",
    artifactsDir: "/tmp/artifacts"
  });
  assert.equal(
    plan.markdownPath,
    "/tmp/vault/Infosec/Blue-Team/2026-07-29__siem-lab__abc123.md"
  );
  assert.equal(plan.indexPath, "/tmp/vault/Infosec/Blue-Team/_index.md");
});

test("appendDelimitedIndexEntry creates delimiters and preserves outer content", () => {
  const existing = [
    "---",
    "type: index",
    "---",
    "",
    "# Blue Team",
    "",
    "- [[manual-note|Manual]]",
    ""
  ].join("\n");
  const next = appendDelimitedIndexEntry(existing, "- [[vid|Video]]");
  assert.match(next, /Manual/);
  assert.ok(next.includes(INDEX_BEGIN));
  assert.ok(next.includes(INDEX_END));
  assert.match(next, /- \[\[vid\|Video\]\]/);
  const again = appendDelimitedIndexEntry(next, "- [[vid|Video]]");
  assert.equal(again, next);
  const withSecond = appendDelimitedIndexEntry(next, "- [[other|Other]]");
  assert.match(withSecond, /Other/);
  const before = withSecond.slice(0, withSecond.indexOf(INDEX_BEGIN));
  assert.match(before, /Manual/);
});

test("writeOutputBundle refuses overwrite by default", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "yt-skill-output-"));
  const vaultDir = path.join(tempDir, "vault");
  const artifactsDir = path.join(tempDir, "artifacts");
  await fs.mkdir(vaultDir, { recursive: true });
  await fs.mkdir(artifactsDir, { recursive: true });
  const videoData = {
    title: "Video",
    channel: "Channel",
    url: "https://www.youtube.com/watch?v=abc123",
    durationSec: 10,
    published: "2026-01-01"
  };
  const plan = buildOutputPlan(videoData, {
    vaultDir,
    artifactsDir,
    now: new Date("2026-01-02T00:00:00Z")
  });
  const payload = {
    plan,
    markdown: "# Test\n",
    skillModel: {
      title: "Video",
      channel: "Channel",
      source: { url: videoData.url },
      summary: [],
      segments: [],
      keyWorkflows: [],
      tools: [],
      actionItems: []
    },
    videoData,
    chunks: [],
    normalizedSegments: [],
    overwrite: false,
    artifacts: true
  };

  await writeOutputBundle(payload);
  await assert.rejects(() => writeOutputBundle(payload), /already exists/);
  await fs.rm(tempDir, { recursive: true, force: true });
});

test("writeOutputBundle rejects vault and artifacts path overlap", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "yt-skill-overlap-"));
  const sharedDir = path.join(tempDir, "shared");
  await fs.mkdir(sharedDir, { recursive: true });
  const videoData = {
    title: "Video",
    channel: "Channel",
    url: "https://www.youtube.com/watch?v=abc123",
    durationSec: 10,
    published: "2026-01-01"
  };
  const plan = buildOutputPlan(videoData, {
    vaultDir: sharedDir,
    artifactsDir: path.join(sharedDir, "nested-artifacts"),
    now: new Date("2026-01-02T00:00:00Z")
  });

  await assert.rejects(() => writeOutputBundle({
    plan,
    markdown: "# Test\n",
    skillModel: {
      title: "Video",
      channel: "Channel",
      source: { url: videoData.url },
      summary: [],
      segments: [],
      keyWorkflows: [],
      tools: [],
      actionItems: []
    },
    videoData,
    chunks: [],
    normalizedSegments: [],
    overwrite: true,
    artifacts: true
  }), /strictly separated/);
  await fs.rm(tempDir, { recursive: true, force: true });
});

test("writeObsidianBundle updates delimited index and refuses video_id dupes", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "yt-skill-obs-"));
  const vaultDir = path.join(tempDir, "vault");
  const artifactsDir = path.join(tempDir, "artifacts");
  await fs.mkdir(path.join(vaultDir, "AI_Engineering"), { recursive: true });
  await fs.writeFile(
    path.join(vaultDir, "AI_Engineering", "_index.md"),
    "---\ntype: index\n---\n\n# AI\n\n- [[keep-me|Keep]]\n",
    "utf8"
  );

  const videoData = {
    title: "Agent Course",
    channel: "Ch",
    url: "https://www.youtube.com/watch?v=dupeVid001",
    durationSec: 10,
    published: "2026-07-01"
  };
  const classification = {
    bucket: "AI_Engineering",
    tags: ["youtube"],
    usedInbox: false
  };
  const plan = buildObsidianPlan(videoData, classification, {
    vaultDir,
    artifactsDir,
    now: new Date("2026-07-02T00:00:00Z")
  });
  const skillModel = {
    title: "Agent Course",
    channel: "Ch",
    source: { url: videoData.url },
    summary: [],
    segments: [],
    keyWorkflows: [],
    tools: [],
    actionItems: []
  };

  await writeObsidianBundle({
    plan,
    markdown: "---\nvideo_id: dupeVid001\n---\n# Agent Course\n",
    skillModel,
    videoData,
    chunks: [],
    normalizedSegments: [],
    classification,
    overwrite: false,
    artifacts: false
  });

  const index = await fs.readFile(plan.indexPath, "utf8");
  assert.match(index, /Keep/);
  assert.match(index, /BEGIN YOUTUBE INGEST/);
  assert.match(index, /Agent Course/);

  await assert.rejects(() => writeObsidianBundle({
    plan: buildObsidianPlan(videoData, { bucket: "_Inbox", usedInbox: true }, {
      vaultDir,
      artifactsDir
    }),
    markdown: "---\nvideo_id: dupeVid001\n---\n",
    skillModel,
    videoData,
    chunks: [],
    normalizedSegments: [],
    classification: { bucket: "_Inbox", usedInbox: true },
    overwrite: false,
    artifacts: false
  }), /already ingested/);

  await fs.rm(tempDir, { recursive: true, force: true });
});

test("writeSkillBundle writes SKILL.md and reference.md", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "yt-skill-skill-"));
  const baseDir = path.join(tempDir, ".cursor", "skills");
  const skillDir = path.join(baseDir, "yt-demo");
  const result = await writeSkillBundle({
    skillPaths: {
      baseDir,
      skillDir,
      skillPath: path.join(skillDir, "SKILL.md"),
      referencePath: path.join(skillDir, "reference.md")
    },
    skillMarkdown: "---\nname: yt-demo\n---\n# Demo\n",
    referenceMarkdown: "# Reference\n",
    overwrite: false,
    writeReference: true
  });
  assert.equal(await fs.readFile(result.skillPath, "utf8"), "---\nname: yt-demo\n---\n# Demo\n");
  assert.equal(await fs.readFile(result.referencePath, "utf8"), "# Reference\n");
  await fs.rm(tempDir, { recursive: true, force: true });
});
