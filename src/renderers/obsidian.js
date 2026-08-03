const { renderMarkdown } = require("../markdown");
const { extractVideoId } = require("../output");

function yamlEscape(value) {
  const text = String(value ?? "");
  if (text === "") {
    return '""';
  }
  if (/[:#{}[\],&*!|>'"%@`]|^\s|\s$|\n/.test(text) || text.includes('"')) {
    return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  }
  return text;
}

function renderYamlList(items) {
  if (!items || items.length === 0) {
    return "  []";
  }
  return items.map((item) => `  - ${yamlEscape(item)}`).join("\n");
}

/**
 * ADR Obsidian frontmatter + existing emoji-section body.
 * No vector-sync — eligibility is mount topology.
 */
function renderObsidianNote(skillModel, classification = {}) {
  const videoId = extractVideoId(skillModel.source?.url || "");
  const created = skillModel.source?.published && skillModel.source.published !== "Unknown"
    ? skillModel.source.published
    : new Date().toISOString().slice(0, 10);
  const bucket = classification.bucket || "_Inbox";
  const tags = classification.tags && classification.tags.length > 0
    ? classification.tags
    : ["youtube"];
  const usedInbox = Boolean(classification.usedInbox) || bucket === "_Inbox";

  const frontmatterLines = [
    "---",
    `title: ${yamlEscape(skillModel.title)}`,
    `source: ${yamlEscape(skillModel.source?.url || "")}`,
    `video_id: ${yamlEscape(videoId)}`,
    `channel: ${yamlEscape(skillModel.channel)}`,
    "type: youtube-skill",
    `created: ${created}`,
    `bucket: ${yamlEscape(bucket)}`,
    "tags:",
    renderYamlList(tags)
  ];

  if (usedInbox) {
    frontmatterLines.push("status: needs-review");
    if (classification.classifyError) {
      frontmatterLines.push(`classify_error: ${yamlEscape(classification.classifyError)}`);
    }
    if (classification.rationale) {
      frontmatterLines.push(`classify_rationale: ${yamlEscape(classification.rationale)}`);
    }
  }

  frontmatterLines.push("---", "");

  const body = renderMarkdown(skillModel);
  return `${frontmatterLines.join("\n")}${body}\n`;
}

module.exports = {
  renderObsidianNote,
  yamlEscape
};
