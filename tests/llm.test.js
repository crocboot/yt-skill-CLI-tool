const test = require("node:test");
const assert = require("node:assert/strict");
const { generateCreativeLog, parseCreativeJson, parseSkillExtractionJson } = require("../src/llm");

test("parseCreativeJson extracts structured creative fields", () => {
  const result = parseCreativeJson(`{
    "inferredPatterns": ["[Inferred] Pattern A"],
    "newConcepts": ["[Speculative] Concept A"],
    "alternativeWorkflows": ["[Grounded] Try flow B"],
    "reflectiveSummary": "Useful synthesis."
  }`);

  assert.deepEqual(result.inferredPatterns, ["[Inferred] Pattern A"]);
  assert.deepEqual(result.newConcepts, ["[Speculative] Concept A"]);
  assert.deepEqual(result.alternativeWorkflows, ["[Grounded] Try flow B"]);
  assert.equal(result.reflectiveSummary, "Useful synthesis.");
});

test("generateCreativeLog returns null without api key", async () => {
  const output = await generateCreativeLog(
    { title: "t", channel: "c", url: "u", transcriptSegments: [] },
    { summary: [], keyWorkflows: [] },
    { apiKey: "" }
  );
  assert.equal(output, null);
});

test("generateCreativeLog handles successful OpenRouter response", async () => {
  const fetchImpl = async () => ({
    ok: true,
    json: async () => ({
      choices: [
        {
          message: {
            content: JSON.stringify({
              inferredPatterns: ["[Inferred] Pattern X"],
              newConcepts: ["[Speculative] Concept X"],
              alternativeWorkflows: ["[Grounded] Workflow X"],
              reflectiveSummary: "Reflective X"
            })
          }
        }
      ]
    })
  });

  const result = await generateCreativeLog(
    {
      title: "Video",
      channel: "Channel",
      url: "https://youtube.com/watch?v=abc",
      transcriptSegments: [{ startSec: 0, endSec: 10, text: "Install and run npm test." }]
    },
    {
      summary: ["Do setup"],
      keyWorkflows: ["Install deps"]
    },
    {
      apiKey: "test-key",
      fetchImpl
    }
  );

  assert.equal(result.reflectiveSummary, "Reflective X");
});

test("parseSkillExtractionJson validates structured extraction output", () => {
  const model = parseSkillExtractionJson(JSON.stringify({
    summary: ["Software fundamentals retain value as AI changes implementation details."],
    segments: [{
      id: "chunk_001",
      timeRange: "02:00-04:00",
      topic: "Software Fundamentals",
      explained: "The speaker argues that design concepts and fundamentals still matter.",
      whyMatters: "They help engineers reason beyond generated code.",
      workflow: ["Identify the design concept", "Validate the state changes", "Apply fundamentals to the implementation"],
      capabilityUplift: "Now you can evaluate AI output with stronger engineering judgment.",
      tools: [],
      evidence: ["chunk_001"]
    }],
    keyWorkflows: ["Apply fundamentals before accepting generated code."],
    tools: [],
    actionItems: ["Practice reviewing generated code against design constraints."]
  }), {
    title: "Talk",
    channel: "Channel",
    url: "https://youtube.com/watch?v=abc",
    durationSec: 100,
    published: "2026-01-01"
  });

  assert.equal(model.version, "skill-model-v1");
  assert.equal(model.segments[0].topic, "Software Fundamentals");
});
