const test = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const {
  expandTilde,
  resolvePath,
  findMissing,
  requiredFor,
  isInside,
  validateConfig,
  resolveConfig,
  formatEnvLoad,
  assertPreflight,
  PreflightError
} = require("../src/preflight");

// This is the defect that already bit once: path.resolve() treats a leading
// ~ as a literal directory, turning VAULT_DIR=~/vault into <cwd>/~/vault.
test("expandTilde expands a leading ~ to the home directory", () => {
  assert.equal(expandTilde("~"), os.homedir());
  assert.equal(expandTilde("~/Documents/vault"), path.join(os.homedir(), "Documents/vault"));
});

test("expandTilde leaves non-tilde and embedded-tilde paths alone", () => {
  assert.equal(expandTilde("/abs/path"), "/abs/path");
  assert.equal(expandTilde("relative/path"), "relative/path");
  assert.equal(expandTilde("/opt/~backup"), "/opt/~backup");
  assert.equal(expandTilde("~user/home"), "~user/home");
  assert.equal(expandTilde(""), "");
});

test("resolvePath never emits a literal ~ segment", () => {
  const resolved = resolvePath("~/Documents/Obsidian/MyVault/03_Resources");
  assert.ok(!resolved.includes("/~/"), `resolved path contains literal ~: ${resolved}`);
  assert.ok(resolved.startsWith(os.homedir()));
  assert.equal(resolvePath(""), "");
});

test("findMissing names each unset required variable for content", () => {
  const missing = findMissing("content", {});
  assert.equal(missing.length, 3);
  assert.ok(missing.some((entry) => entry.startsWith("VAULT_DIR")));
  assert.ok(missing.some((entry) => entry.startsWith("ARTIFACT_DIR")));
  assert.ok(missing.some((entry) => entry.startsWith("VAULT_ROOT")));
});

test("findMissing accepts the deprecated aliases as satisfying their modern names", () => {
  const missing = findMissing("content", {
    YT_SKILL_OUTPUT_DIR: "/v",
    YT_SKILL_ARTIFACTS_DIR: "/a",
    AGENT_INBOX_DIR: "/i"
  });
  assert.deepEqual(missing, []);
});

test("findMissing requires only the inbox for the skill command", () => {
  assert.deepEqual(findMissing("skill", { VAULT_ROOT: "/vr" }), []);
  assert.equal(findMissing("skill", {}).length, 1);
  assert.deepEqual(requiredFor("nonsense"), []);
});

test("isInside detects containment, identity, and siblings", () => {
  assert.equal(isInside("/vault/artifacts", "/vault"), true);
  assert.equal(isInside("/vault", "/vault"), true);
  assert.equal(isInside("/artifacts", "/vault"), false);
  // A sibling whose name merely shares a prefix must not count as inside.
  assert.equal(isInside("/vault-artifacts", "/vault"), false);
  assert.equal(isInside("", "/vault"), false);
});

test("validateConfig errors when artifacts collapse into the vault (F7)", () => {
  const { errors } = validateConfig({
    command: "content",
    vaultDir: "/vault/03_Resources",
    artifactDir: "/vault/03_Resources/artifacts",
    hasApiKey: true
  });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /inside VAULT_DIR/);
});

test("validateConfig accepts a properly separated artifact dir", () => {
  const { errors } = validateConfig({
    command: "content",
    vaultDir: "/vault/03_Resources",
    artifactDir: "/elsewhere/artifacts",
    hasApiKey: true
  }, "/some/cwd");
  assert.deepEqual(errors, []);
});

test("validateConfig warns when the vault sits inside cwd", () => {
  const { warnings } = validateConfig({
    command: "content",
    vaultDir: "/repo/output",
    artifactDir: "/elsewhere",
    hasApiKey: true
  }, "/repo");
  assert.ok(warnings.some((warning) => /falling through to cwd/.test(warning)));
});

test("validateConfig warns loudly about a missing API key", () => {
  const { warnings, errors } = validateConfig({
    command: "content",
    vaultDir: "/v",
    artifactDir: "/a",
    hasApiKey: false
  }, "/cwd");
  assert.ok(warnings.some((warning) => /OPENROUTER_API_KEY/.test(warning)));
  // Missing key degrades quality but must not block the run.
  assert.deepEqual(errors, []);
});

test("resolveConfig prefers modern names over deprecated aliases", async () => {
  const config = await resolveConfig("content", {}, {
    VAULT_DIR: "/modern",
    YT_SKILL_OUTPUT_DIR: "/legacy",
    ARTIFACT_DIR: "/modern-art",
    YT_SKILL_ARTIFACTS_DIR: "/legacy-art"
  });
  assert.equal(config.vaultDir, "/modern");
  assert.equal(config.artifactDir, "/modern-art");
});

test("resolveConfig builds the inbox path under 99_System", async () => {
  const config = await resolveConfig("content", {}, { VAULT_ROOT: "/vault" });
  assert.equal(config.inboxDir, "/vault/99_System/_Agent_Inbox");
});

test("resolveConfig lets --vault override the environment", async () => {
  const config = await resolveConfig("content", { vault: "/from-flag" }, { VAULT_DIR: "/from-env" });
  assert.equal(config.vaultDir, "/from-flag");
});

test("formatEnvLoad distinguishes no-file from already-populated", () => {
  assert.match(formatEnvLoad({ loaded: false, reason: "no .env file", path: "/p" }), /not loaded/);
  assert.match(
    formatEnvLoad({ loaded: true, overrodeNothing: true, added: [], path: "/p" }),
    /already populated/
  );
  assert.match(
    formatEnvLoad({ loaded: true, overrodeNothing: false, added: ["A", "B"], path: "/p" }),
    /loaded 2 key/
  );
});

test("inventoryBuckets reports the discovered set, not an _index.md census", async () => {
  const fsp = require("node:fs/promises");
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "yt-buckets-"));
  await fsp.mkdir(path.join(root, "Anchored"));
  await fsp.writeFile(path.join(root, "Anchored", "_index.md"), "# idx\n");
  await fsp.mkdir(path.join(root, "FallbackOnly"));
  await fsp.mkdir(path.join(root, "Unreachable"));

  const { inventoryBuckets } = require("../src/preflight");
  const inventory = await inventoryBuckets(root, {
    // Stand in for classify.js: discovery finds two of the three folders.
    discoverBuckets: async () => ["Anchored", "FallbackOnly"]
  });

  assert.equal(inventory.exists, true);
  assert.deepEqual(inventory.entries.map((entry) => entry.name), ["Anchored", "FallbackOnly"]);
  assert.equal(inventory.entries.find((entry) => entry.name === "Anchored").hasIndex, true);
  assert.equal(inventory.entries.find((entry) => entry.name === "FallbackOnly").hasIndex, false);
  // A folder discovery never surfaced is the genuinely invisible case (F6).
  assert.deepEqual(inventory.undiscovered, ["Unreachable"]);

  await fsp.rm(root, { recursive: true, force: true });
});

test("inventoryBuckets reports a non-existent vault rather than throwing", async () => {
  const { inventoryBuckets } = require("../src/preflight");
  const inventory = await inventoryBuckets("/definitely/not/a/real/vault/path");
  assert.equal(inventory.exists, false);
  assert.deepEqual(inventory.entries, []);
});

test("assertPreflight throws PreflightError naming the missing variable", async () => {
  const lines = [];
  await assert.rejects(
    () => assertPreflight("content", {}, {
      env: {},
      envLoad: { loaded: false, reason: "no .env file", path: "/p" },
      write: (line) => lines.push(line)
    }),
    (error) => {
      assert.ok(error instanceof PreflightError);
      assert.match(error.message, /VAULT_DIR/);
      return true;
    }
  );
  assert.ok(lines.join("\n").includes("preflight — resolved configuration"));
});

test("assertPreflight fails --audio-only when whisper is absent (D2)", async () => {
  await assert.rejects(
    () => assertPreflight("skill", { audioOnly: true }, {
      env: { VAULT_ROOT: "/vr" },
      envLoad: { loaded: true, overrodeNothing: false, added: ["VAULT_ROOT"], path: "/p" },
      whisperAvailable: async () => false,
      write: () => {}
    }),
    (error) => {
      assert.match(error.message, /whisper/);
      assert.match(error.message, /container/);
      return true;
    }
  );
});

test("assertPreflight passes and reports when configuration is complete", async () => {
  const lines = [];
  const result = await assertPreflight("skill", {}, {
    env: { VAULT_ROOT: "/vr", OPENROUTER_API_KEY: "k" },
    envLoad: { loaded: true, overrodeNothing: false, added: ["VAULT_ROOT"], path: "/p" },
    skillDir: "/repo/.cursor/skills",
    write: (line) => lines.push(line)
  });
  assert.deepEqual(result.errors, []);
  const report = lines.join("\n");
  assert.match(report, /agent inbox/);
  assert.match(report, /\/repo\/\.cursor\/skills/);
});
