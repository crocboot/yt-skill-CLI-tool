function formatDuration(seconds) {
  const safe = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function escapeCell(value) {
  return String(value).replace(/\|/g, "\\|");
}

function renderMarkdown(skillModel) {
  const summaryLines = skillModel.summary.map((item) => `- ${item}`);
  const segmentLines = skillModel.segments.flatMap((segment) => {
    const workflowItems = segment.workflow.map((step, index) => `${index + 1}. ${step}`);
    return [
      `### [${segment.timeRange}] ${segment.topic}`,
      `**Explained**: ${segment.explained}`,
      `**Why matters**: ${segment.whyMatters}`,
      "**Workflow**:",
      ...workflowItems,
      `**Capability Uplift**: ${segment.capabilityUplift}`,
      `**Tools**: ${segment.tools.length > 0 ? segment.tools.map((tool) => `\`${tool}\``).join(", ") : "None"}`,
      ""
    ];
  });
  const keyWorkflowLines = skillModel.keyWorkflows.map((item, index) => `${index + 1}. ${item}`);
  const toolRows = skillModel.tools.map(
    (tool) => `| ${escapeCell(tool.tool)} | ${escapeCell(tool.command)} | ${escapeCell(tool.purpose)} |`
  );
  const actionItems = skillModel.actionItems.map((item) => `- [ ] ${item}`);
  const creativeLog = skillModel.creativeLog || null;
  const creativeLines = creativeLog
    ? [
      "## 🧠 Creative Log (Inferred)",
      "> This section contains model-inferred synthesis and new concept ideas inspired by the tutorial. It may go beyond explicit transcript content.",
      "",
      "### Inferred Patterns",
      ...(creativeLog.inferredPatterns.length > 0
        ? creativeLog.inferredPatterns.map((item) => `- ${item}`)
        : ["- [Inferred] No additional patterns identified."]),
      "",
      "### New Concepts to Explore",
      ...(creativeLog.newConcepts.length > 0
        ? creativeLog.newConcepts.map((item) => `- ${item}`)
        : ["- [Speculative] No new concepts suggested."]),
      "",
      "### Alternative Workflows",
      ...(creativeLog.alternativeWorkflows.length > 0
        ? creativeLog.alternativeWorkflows.map((item) => `- ${item}`)
        : ["- [Inferred] No alternative workflow suggested."]),
      "",
      "### Reflective Summary",
      creativeLog.reflectiveSummary || "No reflective summary generated.",
      ""
    ]
    : [];

  return [
    `# ${skillModel.title} — ${skillModel.channel}`,
    "",
    "## 📱 Source",
    `URL: ${skillModel.source.url} | Duration: ${formatDuration(skillModel.source.durationSec)} | Published: ${skillModel.source.published}`,
    "",
    "## 🎯 Summary",
    ...summaryLines,
    "",
    "## 📋 Segments",
    ...segmentLines,
    "## 🔧 Key Workflows",
    ...keyWorkflowLines,
    "",
    "## 🛠️ Tools",
    "| Tool | Command | Purpose |",
    "|------|---------|---------|",
    ...toolRows,
    "",
    "## 🚀 Action Items",
    ...actionItems,
    "",
    ...creativeLines
  ].join("\n");
}

module.exports = {
  renderMarkdown,
  formatDuration
};
