const fs = require("node:fs/promises");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const os = require("node:os");
const { slugify } = require("./output");

const execFileAsync = promisify(execFile);

async function pathExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve git toplevel for cwd. Does not walk to parent repos' .cursor/.
 * Falls back to finding .git by walking up from cwd only within the same tree.
 */
async function resolveGitRoot(cwd = process.cwd()) {
  const start = path.resolve(cwd);
  try {
    const { stdout } = await execFileAsync("git", ["rev-parse", "--show-toplevel"], {
      cwd: start,
      encoding: "utf8"
    });
    const root = stdout.trim();
    if (root) {
      return path.resolve(root);
    }
  } catch {
    // fall through to .git walk
  }

  let current = start;
  while (true) {
    if (await pathExists(path.join(current, ".git"))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }

  return start;
}

/**
 * Precedence: --out > --global/--project > CURSOR_SKILL_DIR > project-local default.
 * Never walks to an ancestor .cursor/ outside the resolved git root.
 */
async function resolveSkillBaseDir(options = {}) {
  const cwd = options.cwd || process.cwd();

  if (options.out) {
    return path.resolve(cwd, options.out);
  }

  if (options.global) {
    return path.join(os.homedir(), ".cursor", "skills");
  }

  if (options.project) {
    const gitRoot = options.gitRoot || await resolveGitRoot(cwd);
    return path.join(gitRoot, ".cursor", "skills");
  }

  if (process.env.CURSOR_SKILL_DIR) {
    return path.resolve(process.env.CURSOR_SKILL_DIR);
  }

  const gitRoot = options.gitRoot || await resolveGitRoot(cwd);
  return path.join(gitRoot, ".cursor", "skills");
}

function skillDirName(titleOrSlug) {
  const slug = slugify(titleOrSlug);
  return `yt-${slug}`;
}

async function resolveSkillWritePaths(videoData, options = {}) {
  const baseDir = await resolveSkillBaseDir(options);
  const dirName = skillDirName(videoData.title);
  const skillDir = path.join(baseDir, dirName);
  return {
    baseDir,
    skillDir,
    skillPath: path.join(skillDir, "SKILL.md"),
    referencePath: path.join(skillDir, "reference.md"),
    dirName
  };
}

async function ensureSkillBaseDir(baseDir) {
  await fs.mkdir(baseDir, { recursive: true });
  return baseDir;
}

module.exports = {
  resolveGitRoot,
  resolveSkillBaseDir,
  resolveSkillWritePaths,
  skillDirName,
  ensureSkillBaseDir
};
