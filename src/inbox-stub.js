const fs = require("node:fs/promises");
const path = require("node:path");
const { extractVideoId, slugify, writeFileEnsured } = require("./output");

const BEGIN = "%% BEGIN YOUTUBE INGEST STUB %%";
const END = "%% END YOUTUBE INGEST STUB %%";

async function resolveAgentInboxDir(options = {}) {
  if (options.inboxDir) {
    return path.resolve(options.inboxDir);
  }
  if (process.env.AGENT_INBOX_DIR) {
    return path.resolve(process.env.AGENT_INBOX_DIR);
  }
  if (options.vaultRoot) {
    return path.join(path.resolve(options.vaultRoot), "99_System", "_Agent_Inbox");
  }
  if (process.env.VAULT_ROOT) {
    return path.join(path.resolve(process.env.VAULT_ROOT), "99_System", "_Agent_Inbox");
  }
  // If VAULT_DIR is 03_Resources, parent is vault root
  if (process.env.VAULT_DIR) {
    const vaultDir = path.resolve(process.env.VAULT_DIR);
    const parent = path.dirname(vaultDir);
    if (path.basename(vaultDir) === "03_Resources") {
      return path.join(parent, "99_System", "_Agent_Inbox");
    }
    return path.join(vaultDir, "99_System", "_Agent_Inbox");
  }
  return null;
}

function renderInboxStub({ skillModel, classification, locations }) {
  const videoId = extractVideoId(skillModel.source?.url || "");
  const created = new Date().toISOString().slice(0, 10);
  const tags = classification?.tags || ["youtube"];
  const locationLines = [];
  if (locations?.vaultPath) {
    locationLines.push(`- Vault note: \`${locations.vaultPath}\``);
  }
  if (locations?.skillPath) {
    locationLines.push(`- Cursor skill: \`${locations.skillPath}\``);
  }

  return [
    "---",
    `title: ${JSON.stringify(`Ingest stub: ${skillModel.title}`)}`,
    `video_id: ${videoId}`,
    `source: ${JSON.stringify(skillModel.source?.url || "")}`,
    "type: youtube-ingest-stub",
    `created: ${created}`,
    "tags:",
    ...tags.map((tag) => `  - ${tag}`),
    "---",
    "",
    BEGIN,
    "",
    `# Ingest stub: ${skillModel.title}`,
    "",
    "This stub is for OpenClaw memory-core retrieval. Full body is not stored here.",
    "",
    "## Pointers",
    ...locationLines,
    "",
    "## Topics",
    ...(skillModel.segments || []).slice(0, 5).map((segment) => `- ${segment.topic}`),
    "",
    "## Source",
    `- Channel: ${skillModel.channel}`,
    `- URL: ${skillModel.source?.url || ""}`,
    `- Video ID: ${videoId}`,
    "",
    END,
    ""
  ].join("\n");
}

async function writeInboxStub({ skillModel, classification, locations, options = {} }) {
  const inboxDir = await resolveAgentInboxDir(options);
  if (!inboxDir) {
    return null;
  }

  const videoId = extractVideoId(skillModel.source?.url || "");
  const slug = slugify(skillModel.title);
  const fileName = `${createdStamp()}__${slug}__${videoId}__stub.md`;
  const stubPath = path.join(inboxDir, fileName);
  const content = renderInboxStub({ skillModel, classification, locations });
  await writeFileEnsured(stubPath, content);
  return stubPath;
}

function createdStamp(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

module.exports = {
  resolveAgentInboxDir,
  renderInboxStub,
  writeInboxStub,
  BEGIN,
  END
};
