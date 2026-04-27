const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  buildOutputPlan,
  extractVideoId,
  slugify,
  writeOutputBundle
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
