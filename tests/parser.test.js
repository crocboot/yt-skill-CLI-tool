const test = require("node:test");
const assert = require("node:assert/strict");
const {
  parseVideoToSkillModel,
  extractCommands,
  normalizeTranscriptSegments,
  createSemanticChunks,
  validateSkillModel
} = require("../src/parser");
const { renderMarkdown } = require("../src/markdown");

test("extractCommands finds shell commands", () => {
  const text = "Run yt-dlp https://youtube.com/watch?v=abc and then npm test.";
  const commands = extractCommands(text);
  assert.deepEqual(commands, ["yt-dlp https://youtube", "npm test"]);
});

test("parseVideoToSkillModel produces structured content", () => {
  const model = parseVideoToSkillModel({
    title: "Build a CLI Fast",
    channel: "Skill Channel",
    url: "https://youtube.com/watch?v=abc",
    durationSec: 600,
    published: "2026-01-01",
    transcriptSegments: [
      {
        startSec: 0,
        endSec: 120,
        text: "First install tooling. Then run npm test. Finally ship the release."
      },
      {
        startSec: 120,
        endSec: 240,
        text: "Debug common errors and validate each workflow before deployment."
      }
    ]
  });

  assert.equal(model.title, "Build a CLI Fast");
  assert.equal(model.channel, "Skill Channel");
  assert.ok(model.summary.length >= 1);
  assert.ok(model.segments.length >= 1);
  assert.ok(model.keyWorkflows.length >= 1);
  assert.ok(model.tools.length >= 1);
  assert.ok(model.actionItems.length >= 1);
  assert.equal(model.version, "skill-model-v1");
});

test("normalizeTranscriptSegments collapses overlapping subtitle fragments", () => {
  const normalized = normalizeTranscriptSegments([
    { startSec: 1, endSec: 2, text: "Hello everyone" },
    { startSec: 2, endSec: 3, text: "Hello everyone welcome to this software fundamentals talk" },
    { startSec: 3, endSec: 4, text: "welcome to this software fundamentals talk" }
  ]);

  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].text, "Hello everyone welcome to this software fundamentals talk");
});

test("createSemanticChunks builds word windows instead of raw subtitle cues", () => {
  const segments = Array.from({ length: 40 }, (_, index) => ({
    startSec: index * 3,
    endSec: index * 3 + 3,
    text: `Build reliable software systems by practicing design concepts and validating state changes ${index}.`
  }));
  const chunks = createSemanticChunks(segments, { targetWords: 60, overlapWords: 10 });

  assert.ok(chunks.length > 1);
  assert.ok(chunks[0].text.split(/\s+/).length >= 60);
  assert.ok(chunks[0].id.startsWith("chunk_"));
});

test("validateSkillModel rejects placeholder tool commands", () => {
  assert.throws(() => validateSkillModel({
    title: "T",
    channel: "C",
    source: { url: "u" },
    summary: [],
    segments: [{
      timeRange: "00:00-00:10",
      topic: "Topic",
      explained: "Text",
      whyMatters: "Reason",
      workflow: [],
      capabilityUplift: "Now you can",
      tools: ["No explicit command"]
    }],
    keyWorkflows: [],
    tools: [],
    actionItems: []
  }), /placeholder/);
});

test("renderMarkdown follows locked sections", () => {
  const markdown = renderMarkdown({
    title: "A",
    channel: "B",
    source: { url: "u", durationSec: 10, published: "2026-01-01" },
    summary: ["s1", "s2"],
    segments: [
      {
        timeRange: "00:00-02:00",
        topic: "Topic",
        explained: "Explained text",
        whyMatters: "Why text",
        workflow: ["One", "Two"],
        capabilityUplift: "Now you can...",
        tools: ["npm test"]
      }
    ],
    keyWorkflows: ["Do one thing"],
    tools: [{ tool: "npm", command: "npm test", purpose: "Validate build" }],
    actionItems: ["Run tests"]
  });

  assert.ok(markdown.includes("## 📱 Source"));
  assert.ok(markdown.includes("## 🎯 Summary"));
  assert.ok(markdown.includes("## 📋 Segments"));
  assert.ok(markdown.includes("## 🔧 Key Workflows"));
  assert.ok(markdown.includes("## 🛠️ Tools"));
  assert.ok(markdown.includes("## 🚀 Action Items"));
});

test("renderMarkdown appends creative log section when present", () => {
  const markdown = renderMarkdown({
    title: "A",
    channel: "B",
    source: { url: "u", durationSec: 10, published: "2026-01-01" },
    summary: ["s1", "s2"],
    segments: [
      {
        timeRange: "00:00–02:00",
        topic: "Topic",
        explained: "Explained text",
        whyMatters: "Why text",
        workflow: ["One"],
        capabilityUplift: "Now you can...",
        tools: ["npm test"]
      }
    ],
    keyWorkflows: ["Do one thing"],
    tools: [{ tool: "npm", command: "npm test", purpose: "Validate build" }],
    actionItems: ["Run tests"],
    creativeLog: {
      inferredPatterns: ["[Inferred] Pattern one"],
      newConcepts: ["[Speculative] Concept one"],
      alternativeWorkflows: ["[Inferred] Workflow variation"],
      reflectiveSummary: "A concise reflective note."
    }
  });

  assert.ok(markdown.includes("## 🧠 Creative Log (Inferred)"));
  assert.ok(markdown.includes("### Inferred Patterns"));
  assert.ok(markdown.includes("### New Concepts to Explore"));
  assert.ok(markdown.includes("### Alternative Workflows"));
  assert.ok(markdown.includes("### Reflective Summary"));
  assert.ok(markdown.includes("[Speculative] Concept one"));
});
