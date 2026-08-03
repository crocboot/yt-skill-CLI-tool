const { slugify } = require("../output");
const { formatDuration } = require("../markdown");

function escapeCell(value) {
  return String(value).replace(/\|/g, "\\|");
}

function skillName(title) {
  return `yt-${slugify(title)}`;
}

function renderSkillMd(skillModel, options = {}) {
  const topics = (skillModel.segments || [])
    .slice(0, 3)
    .map((segment) => segment.topic)
    .filter(Boolean);
  const name = skillName(skillModel.title);
  const description = [
    `Knowledge from "${skillModel.title}" by ${skillModel.channel}.`,
    topics.length > 0 ? `Use when working on ${topics.join(", ")}.` : "Use for related workflows from this tutorial."
  ].join(" ");

  const whenToUse = (skillModel.summary || []).length > 0
    ? skillModel.summary.map((item) => `- ${item}`)
    : ["- Apply workflows extracted from this tutorial."];

  const workflows = (skillModel.keyWorkflows || []).length > 0
    ? skillModel.keyWorkflows.map((item, index) => `${index + 1}. ${item}`)
    : ["1. Review the source tutorial and reproduce one workflow locally."];

  const toolRows = (skillModel.tools || []).length > 0
    ? skillModel.tools.map(
      (tool) => `| ${escapeCell(tool.tool)} | ${escapeCell(tool.command)} | ${escapeCell(tool.purpose)} |`
    )
    : ["| — | — | No tools extracted |"];

  const segmentLines = (skillModel.segments || []).map(
    (segment) => `- [${segment.timeRange}] ${segment.topic}`
  );

  const lines = [
    "---",
    `name: ${name}`,
    "description: >-",
    `  ${description}`,
    "---",
    "",
    `# ${skillModel.title}`,
    "",
    "## When to use this skill",
    ...whenToUse,
    "",
    "## Core workflows",
    ...workflows,
    "",
    "## Tools reference",
    "| Tool | Command | Purpose |",
    "|------|---------|---------|",
    ...toolRows,
    "",
    "## Segment reference",
    ...(segmentLines.length > 0 ? segmentLines : ["- No segments extracted."]),
    "",
    "## Source",
    `- URL: ${skillModel.source?.url || ""}`,
    `- Channel: ${skillModel.channel}`,
    `- Duration: ${formatDuration(skillModel.source?.durationSec)}`,
    `- Published: ${skillModel.source?.published || "Unknown"}`,
    ""
  ];

  if (options.includeCreativeLog && skillModel.creativeLog) {
    const log = skillModel.creativeLog;
    lines.push(
      "## Creative log (optional)",
      "> Speculative; verify before acting.",
      "",
      "### Inferred patterns",
      ...(log.inferredPatterns || []).map((item) => `- ${item}`),
      "",
      "### New concepts",
      ...(log.newConcepts || []).map((item) => `- ${item}`),
      ""
    );
  }

  return lines.join("\n");
}

function renderSkillReference(skillModel) {
  const segmentBlocks = (skillModel.segments || []).flatMap((segment) => [
    `### [${segment.timeRange}] ${segment.topic}`,
    `**Explained**: ${segment.explained}`,
    `**Why matters**: ${segment.whyMatters}`,
    "**Workflow**:",
    ...(segment.workflow || []).map((step, index) => `${index + 1}. ${step}`),
    `**Capability uplift**: ${segment.capabilityUplift}`,
    `**Tools**: ${(segment.tools || []).length > 0 ? segment.tools.map((tool) => `\`${tool}\``).join(", ") : "None"}`,
    ""
  ]);

  return [
    `# Reference: ${skillModel.title}`,
    "",
    "Full segment detail for the companion SKILL.md.",
    "",
    "## Segments",
    ...segmentBlocks,
    "## Action items",
    ...(skillModel.actionItems || []).map((item) => `- [ ] ${item}`),
    ""
  ].join("\n");
}

module.exports = {
  renderSkillMd,
  renderSkillReference,
  skillName
};
