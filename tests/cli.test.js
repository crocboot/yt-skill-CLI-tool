const test = require("node:test");
const assert = require("node:assert/strict");
const { parseArgs } = require("../src/cli");

test("parseArgs supports ingest content", () => {
  const { options, url } = parseArgs([
    "ingest",
    "content",
    "https://youtube.com/watch?v=abc",
    "--dual",
    "--bucket",
    "AI_Engineering",
    "--verbose"
  ]);
  assert.equal(options.command, "content");
  assert.equal(url, "https://youtube.com/watch?v=abc");
  assert.equal(options.dual, true);
  assert.equal(options.bucket, "AI_Engineering");
  assert.equal(options.verbose, true);
  assert.equal(options.creativeLog, true);
});

test("parseArgs supports ingest skill with --global", () => {
  const { options, url } = parseArgs([
    "ingest",
    "skill",
    "https://youtube.com/watch?v=abc",
    "--global"
  ]);
  assert.equal(options.command, "skill");
  assert.equal(url, "https://youtube.com/watch?v=abc");
  assert.equal(options.global, true);
  assert.equal(options.creativeLog, false);
});

test("parseArgs bare URL is deprecated content path", () => {
  const { options, url } = parseArgs(["https://youtube.com/watch?v=abc"]);
  assert.equal(options.command, "content");
  assert.equal(options.deprecatedBare, true);
  assert.equal(url, "https://youtube.com/watch?v=abc");
});

test("parseArgs --creative-log enables skill creative appendix", () => {
  const { options } = parseArgs([
    "ingest",
    "skill",
    "https://youtube.com/watch?v=abc",
    "--creative-log"
  ]);
  assert.equal(options.creativeLog, true);
});

test("parseArgs --project and --out", () => {
  const { options } = parseArgs([
    "ingest",
    "skill",
    "https://youtube.com/watch?v=abc",
    "--project",
    "--out",
    "/tmp/skills"
  ]);
  assert.equal(options.project, true);
  assert.equal(options.out, "/tmp/skills");
});
