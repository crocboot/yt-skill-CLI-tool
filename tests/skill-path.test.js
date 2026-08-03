const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  resolveGitRoot,
  resolveSkillBaseDir,
  resolveSkillWritePaths,
  skillDirName
} = require("../src/skill-path");

test("skillDirName prefixes yt-", () => {
  assert.equal(skillDirName("Hello World!"), "yt-hello-world");
});

test("resolveSkillBaseDir prefers --out over everything", async () => {
  const dir = await resolveSkillBaseDir({
    out: "/tmp/custom-skills",
    global: true,
    project: true,
    cwd: process.cwd()
  });
  assert.equal(dir, path.resolve("/tmp/custom-skills"));
});

test("resolveSkillBaseDir --global uses home .cursor/skills", async () => {
  const dir = await resolveSkillBaseDir({ global: true, cwd: process.cwd() });
  assert.equal(dir, path.join(os.homedir(), ".cursor", "skills"));
});

test("resolveSkillBaseDir --project uses provided gitRoot", async () => {
  const dir = await resolveSkillBaseDir({
    project: true,
    gitRoot: "/tmp/repo",
    cwd: "/tmp/repo/src"
  });
  assert.equal(dir, path.join("/tmp/repo", ".cursor", "skills"));
});

test("resolveSkillBaseDir uses CURSOR_SKILL_DIR when no flags", async () => {
  const prev = process.env.CURSOR_SKILL_DIR;
  process.env.CURSOR_SKILL_DIR = "/tmp/env-skills";
  try {
    const dir = await resolveSkillBaseDir({ cwd: process.cwd() });
    assert.equal(dir, path.resolve("/tmp/env-skills"));
  } finally {
    if (prev === undefined) {
      delete process.env.CURSOR_SKILL_DIR;
    } else {
      process.env.CURSOR_SKILL_DIR = prev;
    }
  }
});

test("resolveSkillBaseDir defaults to git-root .cursor/skills", async () => {
  const prev = process.env.CURSOR_SKILL_DIR;
  delete process.env.CURSOR_SKILL_DIR;
  try {
    const gitRoot = await resolveGitRoot(process.cwd());
    const dir = await resolveSkillBaseDir({ cwd: process.cwd(), gitRoot });
    assert.equal(dir, path.join(gitRoot, ".cursor", "skills"));
  } finally {
    if (prev !== undefined) {
      process.env.CURSOR_SKILL_DIR = prev;
    }
  }
});

test("resolveSkillWritePaths builds yt-slug/SKILL.md under base", async () => {
  const paths = await resolveSkillWritePaths(
    { title: "Token Efficiency" },
    { out: "/tmp/skills-root" }
  );
  assert.equal(paths.skillPath, path.join("/tmp/skills-root", "yt-token-efficiency", "SKILL.md"));
  assert.equal(paths.referencePath, path.join("/tmp/skills-root", "yt-token-efficiency", "reference.md"));
});

test("resolveGitRoot finds this repository", async () => {
  const root = await resolveGitRoot(path.join(process.cwd(), "src"));
  assert.ok(await fs.access(path.join(root, "package.json")).then(() => true, () => false));
});
