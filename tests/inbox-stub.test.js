const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  renderInboxStub,
  writeInboxStub,
  resolveAgentInboxDir
} = require("../src/inbox-stub");

const skillModel = {
  title: "Agents 101",
  channel: "AI",
  source: { url: "https://www.youtube.com/watch?v=abc123XYZ01", published: "2026-01-01" },
  segments: [{ topic: "Tools" }, { topic: "Loops" }]
};

test("resolveAgentInboxDir prefers AGENT_INBOX_DIR", async () => {
  const prev = process.env.AGENT_INBOX_DIR;
  process.env.AGENT_INBOX_DIR = "/tmp/agent-inbox";
  try {
    assert.equal(await resolveAgentInboxDir({}), path.resolve("/tmp/agent-inbox"));
  } finally {
    if (prev === undefined) {
      delete process.env.AGENT_INBOX_DIR;
    } else {
      process.env.AGENT_INBOX_DIR = prev;
    }
  }
});

test("resolveAgentInboxDir derives from VAULT_DIR ending in 03_Resources", async () => {
  const prevInbox = process.env.AGENT_INBOX_DIR;
  const prevVault = process.env.VAULT_DIR;
  delete process.env.AGENT_INBOX_DIR;
  process.env.VAULT_DIR = "/vault/MyVault/03_Resources";
  try {
    assert.equal(
      await resolveAgentInboxDir({}),
      path.join("/vault/MyVault", "99_System", "_Agent_Inbox")
    );
  } finally {
    if (prevInbox === undefined) {
      delete process.env.AGENT_INBOX_DIR;
    } else {
      process.env.AGENT_INBOX_DIR = prevInbox;
    }
    if (prevVault === undefined) {
      delete process.env.VAULT_DIR;
    } else {
      process.env.VAULT_DIR = prevVault;
    }
  }
});

test("renderInboxStub includes pointers and topics", () => {
  const md = renderInboxStub({
    skillModel,
    classification: { tags: ["youtube", "agents"] },
    locations: {
      vaultPath: "/vault/AI_Engineering/note.md",
      skillPath: "/repo/.cursor/skills/yt-agents-101/SKILL.md"
    }
  });
  assert.match(md, /type: youtube-ingest-stub/);
  assert.match(md, /video_id: abc123XYZ01/);
  assert.match(md, /Vault note:/);
  assert.match(md, /Cursor skill:/);
  assert.match(md, /- Tools/);
});

test("writeInboxStub writes file under inbox dir", async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "yt-inbox-"));
  const stubPath = await writeInboxStub({
    skillModel,
    classification: { tags: ["youtube"] },
    locations: { vaultPath: "/x.md" },
    options: { inboxDir: temp }
  });
  assert.ok(stubPath);
  const content = await fs.readFile(stubPath, "utf8");
  assert.match(content, /Agents 101/);
  await fs.rm(temp, { recursive: true, force: true });
});
