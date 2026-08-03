const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  discoverBuckets,
  classifyBucket,
  parseClassifyJson,
  CONFIDENCE_THRESHOLD
} = require("../src/classify");

async function makeVault() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "yt-skill-vault-"));
  await fs.mkdir(path.join(root, "Infosec", "Blue-Team"), { recursive: true });
  await fs.writeFile(
    path.join(root, "Infosec", "Blue-Team", "_index.md"),
    "# Blue Team\n",
    "utf8"
  );
  await fs.mkdir(path.join(root, "AI_Engineering"), { recursive: true });
  await fs.writeFile(
    path.join(root, "AI_Engineering", "note.md"),
    "# note\n",
    "utf8"
  );
  await fs.mkdir(path.join(root, "YouTube_Skills", "Docs"), { recursive: true });
  await fs.writeFile(
    path.join(root, "YouTube_Skills", "Docs", "plan.md"),
    "# plan\n",
    "utf8"
  );
  await fs.mkdir(path.join(root, "Excalidraw"), { recursive: true });
  await fs.writeFile(
    path.join(root, "Excalidraw", "drawing.md"),
    "# draw\n",
    "utf8"
  );
  return root;
}

test("discoverBuckets finds index and content folders, skips Docs/Excalidraw", async () => {
  const root = await makeVault();
  const buckets = await discoverBuckets(root);
  assert.ok(buckets.includes("Infosec/Blue-Team"));
  assert.ok(buckets.includes("AI_Engineering"));
  assert.ok(buckets.includes("YouTube_Skills"));
  assert.ok(!buckets.some((bucket) => bucket.toLowerCase().includes("excalidraw")));
  assert.ok(!buckets.some((bucket) => bucket.endsWith("/Docs") || bucket === "Docs"));
  await fs.rm(root, { recursive: true, force: true });
});

test("parseClassifyJson rejects unknown buckets", () => {
  assert.throws(
    () => parseClassifyJson('{"bucket":"Nope","confidence":0.9,"tags":[],"rationale":"x"}', ["AI_Engineering"]),
    /invalid bucket/
  );
});

test("classifyBucket uses manual --bucket when valid", async () => {
  const root = await makeVault();
  const result = await classifyBucket(
    { title: "t", channel: "c" },
    { summary: [], segments: [] },
    root,
    { bucket: "AI_Engineering" }
  );
  assert.equal(result.bucket, "AI_Engineering");
  assert.equal(result.usedInbox, false);
  await fs.rm(root, { recursive: true, force: true });
});

test("classifyBucket falls back to _Inbox for unknown manual bucket", async () => {
  const root = await makeVault();
  const result = await classifyBucket(
    { title: "t", channel: "c" },
    { summary: [], segments: [] },
    root,
    { bucket: "Does-Not-Exist" }
  );
  assert.equal(result.bucket, "_Inbox");
  assert.equal(result.status, "needs-review");
  assert.equal(result.usedInbox, true);
  await fs.rm(root, { recursive: true, force: true });
});

test("classifyBucket falls back to _Inbox without API key", async () => {
  const root = await makeVault();
  const prev = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  const result = await classifyBucket(
    { title: "SIEM tutorial", channel: "c" },
    { summary: ["SOC"], segments: [{ topic: "Blue team" }] },
    root,
    {}
  );
  assert.equal(result.bucket, "_Inbox");
  assert.equal(result.usedInbox, true);
  if (prev) {
    process.env.OPENROUTER_API_KEY = prev;
  }
  await fs.rm(root, { recursive: true, force: true });
});

test("classifyBucket files low-confidence results to _Inbox", async () => {
  const root = await makeVault();
  const result = await classifyBucket(
    { title: "t", channel: "c" },
    { summary: ["x"], segments: [{ topic: "y" }] },
    root,
    {
      apiKey: "test-key",
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                bucket: "AI_Engineering",
                confidence: CONFIDENCE_THRESHOLD - 0.1,
                tags: ["ai"],
                rationale: "maybe"
              })
            }
          }]
        })
      })
    }
  );
  assert.equal(result.bucket, "_Inbox");
  assert.equal(result.usedInbox, true);
  await fs.rm(root, { recursive: true, force: true });
});

test("classifyBucket accepts high-confidence LLM result", async () => {
  const root = await makeVault();
  const result = await classifyBucket(
    { title: "t", channel: "c" },
    { summary: ["x"], segments: [{ topic: "y" }] },
    root,
    {
      apiKey: "test-key",
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          choices: [{
            message: {
              content: JSON.stringify({
                bucket: "Infosec/Blue-Team",
                confidence: 0.91,
                tags: ["siem"],
                rationale: "blue team"
              })
            }
          }]
        })
      })
    }
  );
  assert.equal(result.bucket, "Infosec/Blue-Team");
  assert.equal(result.usedInbox, false);
  assert.ok(result.tags.includes("youtube"));
  await fs.rm(root, { recursive: true, force: true });
});
