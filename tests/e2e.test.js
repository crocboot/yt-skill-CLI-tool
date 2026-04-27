const test = require("node:test");
const assert = require("node:assert/strict");
const { parseVideoToSkillModel } = require("../src/parser");
const { renderMarkdown } = require("../src/markdown");

const SAMPLE_URLS = [
  "https://youtube.com/watch?v=abc123def01",
  "https://youtube.com/watch?v=abc123def02",
  "https://youtube.com/watch?v=abc123def03"
];

test("e2e schema check for 3 sample URLs", async (t) => {
  if (process.env.RUN_E2E !== "1") {
    t.skip("Set RUN_E2E=1 to run external URL e2e tests.");
    return;
  }

  for (const sampleUrl of SAMPLE_URLS) {
    const model = parseVideoToSkillModel({
      title: "Sample Video",
      channel: "Sample Channel",
      url: sampleUrl,
      durationSec: 3700,
      published: "2026-01-01",
      transcriptSegments: [
        {
          startSec: 0,
          endSec: 180,
          text: "Install tooling and configure the environment. Run yt-dlp --help."
        },
        {
          startSec: 180,
          endSec: 360,
          text: "Validate output, test the script, and ship a clean release."
        }
      ]
    });

    const markdown = renderMarkdown(model);
    assert.ok(markdown.startsWith("# "));
    assert.ok(markdown.includes("## 📋 Segments"));
    assert.ok(markdown.includes("## 🛠️ Tools"));
    assert.ok(markdown.includes(sampleUrl));
  }
});
