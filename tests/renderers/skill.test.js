const test = require("node:test");
const assert = require("node:assert/strict");
const { renderSkillMd, renderSkillReference, skillName } = require("../../src/renderers/skill");

const skillModel = {
  title: "You're Probably Wasting Tokens",
  channel: "Matthew Berman",
  source: {
    url: "https://www.youtube.com/watch?v=QNEo_tl-nhw",
    durationSec: 969,
    published: "2026-07-23"
  },
  summary: ["Token efficiency matters"],
  segments: [{
    timeRange: "00:00-01:00",
    topic: "Token costs",
    explained: "Pricing",
    whyMatters: "Budget",
    workflow: ["Compare models"],
    capabilityUplift: "Pick cheaper models",
    tools: []
  }],
  keyWorkflows: ["Compare cost per task"],
  tools: [{ tool: "openrouter", command: "curl api", purpose: "Route models" }],
  actionItems: ["Audit spend"],
  creativeLog: {
    inferredPatterns: ["[Inferred] Cache prompts"],
    newConcepts: ["[Speculative] Token budgets"],
    alternativeWorkflows: [],
    reflectiveSummary: "Be thrifty"
  }
};

test("skillName prefixes yt- slug", () => {
  assert.equal(skillName("You're Probably Wasting Tokens"), "yt-youre-probably-wasting-tokens");
});

test("renderSkillMd emits Cursor skill frontmatter and workflows", () => {
  const md = renderSkillMd(skillModel);
  assert.match(md, /^---\nname: yt-youre-probably-wasting-tokens\n/);
  assert.match(md, /description: >-/);
  assert.match(md, /## When to use this skill/);
  assert.match(md, /## Core workflows/);
  assert.match(md, /openrouter/);
  assert.doesNotMatch(md, /## Creative log/);
});

test("renderSkillMd can include creative log", () => {
  const md = renderSkillMd(skillModel, { includeCreativeLog: true });
  assert.match(md, /## Creative log/);
  assert.match(md, /Cache prompts/);
});

test("renderSkillReference includes full segments", () => {
  const md = renderSkillReference(skillModel);
  assert.match(md, /Token costs/);
  assert.match(md, /\*\*Explained\*\*: Pricing/);
});
