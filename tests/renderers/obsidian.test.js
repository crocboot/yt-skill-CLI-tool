const test = require("node:test");
const assert = require("node:assert/strict");
const { renderObsidianNote } = require("../../src/renderers/obsidian");

const skillModel = {
  title: "Build a Homelab SIEM",
  channel: "SecChannel",
  source: {
    url: "https://www.youtube.com/watch?v=AbJOa5SKMgk",
    durationSec: 120,
    published: "2026-07-29"
  },
  summary: ["Set up SIEM"],
  segments: [{
    timeRange: "00:00-01:00",
    topic: "SIEM basics",
    explained: "Overview",
    whyMatters: "Detection",
    workflow: ["Install"],
    capabilityUplift: "Monitor",
    tools: []
  }],
  keyWorkflows: ["Deploy SIEM"],
  tools: [],
  actionItems: ["Practice"]
};

test("renderObsidianNote emits ADR frontmatter without vector-sync", () => {
  const md = renderObsidianNote(skillModel, {
    bucket: "Infosec/Blue-Team",
    tags: ["youtube", "siem"],
    usedInbox: false
  });
  assert.match(md, /^---\n/);
  assert.match(md, /title: Build a Homelab SIEM/);
  assert.match(md, /video_id: AbJOa5SKMgk/);
  assert.match(md, /type: youtube-skill/);
  assert.match(md, /bucket: Infosec\/Blue-Team/);
  assert.doesNotMatch(md, /vector-sync/);
  assert.match(md, /## 🎯 Summary/);
});

test("renderObsidianNote marks inbox needs-review", () => {
  const md = renderObsidianNote(skillModel, {
    bucket: "_Inbox",
    tags: ["youtube"],
    usedInbox: true,
    classifyError: "Low confidence",
    rationale: "Unclear topic"
  });
  assert.match(md, /status: needs-review/);
  assert.match(md, /classify_error: Low confidence/);
  assert.match(md, /bucket: _Inbox/);
});
