const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { getVideoData, TranscriptError, isYouTubeUrl } = require("../src/transcript");

test("isYouTubeUrl validates known hosts", () => {
  assert.equal(isYouTubeUrl("https://youtube.com/watch?v=abc"), true);
  assert.equal(isYouTubeUrl("https://youtu.be/abc"), true);
  assert.equal(isYouTubeUrl("https://example.com/watch?v=abc"), false);
});

test("getVideoData uses transcript-first path", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "yt-skill-test-"));
  const vttPath = path.join(tempRoot, "abc.vtt");

  const commandRunner = async (command, args) => {
    if (command === "yt-dlp" && args.includes("--dump-single-json")) {
      return {
        stdout: JSON.stringify({
          title: "Video",
          channel: "Channel",
          duration: 120,
          upload_date: "20260101"
        }),
        stderr: ""
      };
    }

    if (command === "yt-dlp" && args.includes("--write-auto-sub")) {
      await fs.writeFile(
        vttPath,
        "WEBVTT\n\n00:00:00.000 --> 00:00:04.000\nInstall dependencies.\n",
        "utf8"
      );
      return { stdout: "", stderr: "" };
    }

    return { stdout: "", stderr: "" };
  };

  const originalMkdtemp = fs.mkdtemp;
  fs.mkdtemp = async () => tempRoot;
  try {
    const result = await getVideoData("https://youtube.com/watch?v=abc", {
      lang: "en",
      commandRunner
    });
    assert.equal(result.title, "Video");
    assert.equal(result.transcriptSegments.length, 1);
  } finally {
    fs.mkdtemp = originalMkdtemp;
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test("getVideoData rejects invalid URL", async () => {
  await assert.rejects(
    () => getVideoData("not-a-url"),
    (error) => error instanceof TranscriptError && error.code === "INVALID_URL"
  );
});
