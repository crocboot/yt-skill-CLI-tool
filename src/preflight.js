const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);

class PreflightError extends Error {
  constructor(message, missing = []) {
    super(message);
    this.name = "PreflightError";
    this.missing = missing;
  }
}

/**
 * path.resolve() treats a leading ~ as a literal directory name, which turns
 * VAULT_DIR=~/vault into <cwd>/~/vault. Expand before any resolve() call.
 */
function expandTilde(value) {
  if (typeof value !== "string" || value.length === 0) {
    return value;
  }
  if (value === "~") {
    return os.homedir();
  }
  if (value.startsWith("~/")) {
    return path.join(os.homedir(), value.slice(2));
  }
  return value;
}

function resolvePath(value) {
  return value ? path.resolve(expandTilde(value)) : "";
}

/**
 * Load .env from the repo root using the native loader, so native and
 * container invocations resolve configuration through the same code path
 * (D2). Podman's --env-file has already populated process.env by this point;
 * real environment variables win, which keeps the container authoritative.
 */
function loadDotEnv(repoRoot = path.join(__dirname, "..")) {
  const envPath = path.join(repoRoot, ".env");
  if (!fs.existsSync(envPath)) {
    return { loaded: false, path: envPath, reason: "no .env file" };
  }
  if (typeof process.loadEnvFile !== "function") {
    return { loaded: false, path: envPath, reason: "node <20.12, process.loadEnvFile unavailable" };
  }
  const before = new Set(Object.keys(process.env));
  process.loadEnvFile(envPath);
  const added = Object.keys(process.env).filter((key) => !before.has(key));
  // An empty `added` is the normal container case: --env-file already
  // populated process.env, so loadEnvFile overrides nothing. That is correct
  // behaviour, not a failure to load — the caller distinguishes the two.
  return { loaded: true, path: envPath, added, overrodeNothing: added.length === 0 };
}

/**
 * Which variables must be set for a given command. Derived from the review's
 * root-cause table: an unset vault silently becomes cwd, and an unset inbox
 * silently drops the OpenClaw bridge. Both are hard failures.
 */
function requiredFor(command) {
  if (command === "content") {
    return [
      { name: "VAULT_DIR", alt: ["YT_SKILL_OUTPUT_DIR"] },
      { name: "ARTIFACT_DIR", alt: ["YT_SKILL_ARTIFACTS_DIR"] },
      { name: "VAULT_ROOT", alt: ["AGENT_INBOX_DIR"] }
    ];
  }
  if (command === "skill") {
    // The stub is written on every run regardless of command, so the inbox
    // must still resolve; the vault itself is not consulted.
    return [{ name: "VAULT_ROOT", alt: ["AGENT_INBOX_DIR"] }];
  }
  return [];
}

function findMissing(command, env = process.env) {
  return requiredFor(command)
    .filter((spec) => {
      const names = [spec.name, ...(spec.alt || [])];
      return !names.some((name) => env[name]);
    })
    .map((spec) => (spec.alt && spec.alt.length > 0
      ? `${spec.name} (or ${spec.alt.join(" / ")})`
      : spec.name));
}

async function pathExists(target) {
  try {
    await fsp.access(target);
    return true;
  } catch {
    return false;
  }
}

async function whisperAvailable() {
  try {
    await execFileAsync("whisper", ["--help"], { timeout: 10000 });
    return true;
  } catch (error) {
    // Present but exiting non-zero still counts as installed; only a missing
    // binary reports ENOENT.
    return Boolean(error) && error.code !== "ENOENT";
  }
}

/**
 * Report the bucket set the classifier will actually see.
 *
 * discoverBuckets() is the authority — it prefers _index.md but also accepts
 * leaf folders and folders merely containing markdown, so an _index.md census
 * alone badly understates what is classifiable. Report the discovered set,
 * annotate which entries carry an _index.md, and separately flag any
 * top-level folder that discovery misses entirely (F6).
 */
async function inventoryBuckets(vaultDir, deps = {}) {
  const root = resolvePath(vaultDir);
  if (!root || !(await pathExists(root))) {
    return { root, exists: false, entries: [], undiscovered: [] };
  }

  const discover = deps.discoverBuckets || require("./classify").discoverBuckets;
  let discovered = [];
  try {
    discovered = await discover(root);
  } catch (error) {
    return { root, exists: true, error: error.message, entries: [], undiscovered: [] };
  }

  const entries = [];
  for (const name of discovered) {
    entries.push({ name, hasIndex: await pathExists(path.join(root, name, "_index.md")) });
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));

  // Top-level folders discovery never surfaced — genuinely unreachable.
  let topLevel = [];
  try {
    topLevel = (await fsp.readdir(root, { withFileTypes: true }))
      .filter((dirent) => dirent.isDirectory() && !dirent.name.startsWith("."))
      .map((dirent) => dirent.name);
  } catch {
    topLevel = [];
  }
  const discoveredTop = new Set(discovered.map((name) => name.split("/")[0]));
  const undiscovered = topLevel.filter((name) => !discoveredTop.has(name)).sort();

  return { root, exists: true, entries, undiscovered };
}

/**
 * Resolve every path the run will touch, without writing anything.
 */
async function resolveConfig(command, options = {}, env = process.env) {
  const vaultDir = resolvePath(options.vault || env.VAULT_DIR || env.YT_SKILL_OUTPUT_DIR || "");
  const artifactDir = resolvePath(env.ARTIFACT_DIR || env.YT_SKILL_ARTIFACTS_DIR || "");
  const vaultRoot = resolvePath(env.VAULT_ROOT || "");
  const inboxDir = env.AGENT_INBOX_DIR
    ? resolvePath(env.AGENT_INBOX_DIR)
    : (vaultRoot ? path.join(vaultRoot, "99_System", "_Agent_Inbox") : "");

  return {
    command,
    vaultDir,
    artifactDir,
    vaultRoot,
    inboxDir,
    skillDir: "",
    hasApiKey: Boolean(env.OPENROUTER_API_KEY),
    extractModel: env.YT_SKILL_EXTRACT_MODEL || "(default)",
    classifyModel: env.YT_SKILL_CLASSIFY_MODEL || "(default)"
  };
}

function isInside(child, parent) {
  if (!child || !parent) {
    return false;
  }
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/**
 * Validate resolved config. Returns { errors, warnings }.
 */
function validateConfig(config, cwd = process.cwd()) {
  const errors = [];
  const warnings = [];

  if (config.command === "content") {
    if (config.artifactDir && config.vaultDir && isInside(config.artifactDir, config.vaultDir)) {
      errors.push(
        `ARTIFACT_DIR (${config.artifactDir}) is inside VAULT_DIR (${config.vaultDir}). `
        + "Debug artifacts must not be written into the vault; this collapse silently "
        + "disables artifact writing (F7)."
      );
    }
    if (config.vaultDir && isInside(config.vaultDir, cwd)) {
      warnings.push(
        `VAULT_DIR (${config.vaultDir}) is inside the current working directory — `
        + "the signature of an unset vault falling through to cwd."
      );
    }
  }

  if (!config.hasApiKey) {
    warnings.push(
      "OPENROUTER_API_KEY is unset. Extraction will fall back to the deterministic "
      + "parser, which produces placeholder topic names. Output will be low quality."
    );
  }

  return { errors, warnings };
}

/**
 * Distinguish "no file" from "file read, but every key was already set in the
 * environment" — the latter is the container norm and must not read as a
 * failure to load (A4.7).
 */
function formatEnvLoad(envLoad) {
  if (!envLoad.loaded) {
    return `not loaded — ${envLoad.reason} (${envLoad.path})`;
  }
  if (envLoad.overrodeNothing) {
    return `read, no new keys — environment already populated (${envLoad.path})`;
  }
  return `loaded ${envLoad.added.length} key(s) (${envLoad.path})`;
}

function formatReport(config, { buckets, whisper, envLoad, validation }) {
  const lines = [];
  const row = (label, value) => lines.push(`  ${String(label).padEnd(16)}${value}`);

  lines.push("preflight — resolved configuration");
  row("command", `ingest ${config.command}`);
  row(".env", formatEnvLoad(envLoad));
  row("vault", config.vaultDir || "(unset)");
  row("artifacts", config.artifactDir || "(unset)");
  row("vault root", config.vaultRoot || "(unset)");
  row("agent inbox", config.inboxDir || "(unset)");
  row("skill dir", config.skillDir || "(n/a for this command)");
  row("api key", config.hasApiKey ? "present" : "MISSING");
  row("extract model", config.extractModel);
  row("classify model", config.classifyModel);
  if (whisper && whisper.checked) {
    row("whisper", whisper.available ? "present" : "MISSING");
  }

  if (buckets) {
    if (!buckets.exists) {
      row("buckets", `vault dir does not exist: ${buckets.root}`);
    } else if (buckets.error) {
      row("buckets", `discovery failed: ${buckets.error}`);
    } else {
      const indexed = buckets.entries.filter((entry) => entry.hasIndex).length;
      row("buckets", `${buckets.entries.length} classifiable (${indexed} with _index.md)`);
      for (const entry of buckets.entries) {
        lines.push(`      ${entry.hasIndex ? "[x]" : "[ ]"} ${entry.name}`);
      }
      if (indexed < buckets.entries.length) {
        lines.push(
          `  note: ${buckets.entries.length - indexed} bucket(s) are reachable only via the `
          + "leaf/markdown fallbacks, not an _index.md anchor (F6)."
        );
      }
      if (buckets.undiscovered.length > 0) {
        lines.push(
          `  warning: ${buckets.undiscovered.length} top-level folder(s) invisible to the `
          + `classifier: ${buckets.undiscovered.join(", ")}`
        );
      }
    }
  }

  for (const warning of validation.warnings) {
    lines.push(`  warning: ${warning}`);
  }

  return lines.join("\n");
}

/**
 * Full preflight. Returns a report plus any hard errors; the caller decides
 * how to surface them.
 */
async function runPreflight(command, options = {}, deps = {}) {
  const envLoad = deps.envLoad || loadDotEnv();
  const env = deps.env || process.env;

  const missing = findMissing(command, env);
  const config = await resolveConfig(command, options, env);
  if (deps.skillDir) {
    config.skillDir = deps.skillDir;
  }

  const whisper = { checked: Boolean(options.audioOnly), available: false };
  if (whisper.checked) {
    whisper.available = await (deps.whisperAvailable || whisperAvailable)();
  }

  const buckets = command === "content" && config.vaultDir
    ? await inventoryBuckets(config.vaultDir)
    : null;

  const validation = validateConfig(config, deps.cwd);
  const report = formatReport(config, { buckets, whisper, envLoad, validation });

  const errors = [...validation.errors];
  if (missing.length > 0) {
    errors.unshift(
      `Missing required configuration for \`ingest ${command}\`: ${missing.join(", ")}. `
      + "Set them in .env (see .env.example)."
    );
  }
  if (whisper.checked && !whisper.available) {
    errors.push(
      "--audio-only requires whisper, which is not installed on this host. "
      + "Native execution is captions-only by design (D2); run the container "
      + "image instead, which bundles whisper."
    );
  }

  return { config, buckets, whisper, envLoad, report, errors, missing, validation };
}

/**
 * Fail-loud entry point (F8). Prints the resolved-configuration report on
 * every run, then throws on any hard error rather than returning it for the
 * caller to forget to check.
 */
async function assertPreflight(command, options = {}, deps = {}) {
  const result = await runPreflight(command, options, deps);
  const write = deps.write || ((line) => process.stderr.write(`${line}\n`));

  write(result.report);

  if (result.errors.length > 0) {
    for (const error of result.errors) {
      write(`  ERROR: ${error}`);
    }
    throw new PreflightError(result.errors.join(" "), result.missing);
  }
  return result;
}

module.exports = {
  PreflightError,
  assertPreflight,
  formatEnvLoad,
  expandTilde,
  resolvePath,
  loadDotEnv,
  requiredFor,
  findMissing,
  inventoryBuckets,
  resolveConfig,
  validateConfig,
  formatReport,
  runPreflight,
  whisperAvailable,
  isInside
};
