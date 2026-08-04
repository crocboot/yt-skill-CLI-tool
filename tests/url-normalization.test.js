const test = require("node:test");
const assert = require("node:assert/strict");
const { extractVideoId, parseVideoId } = require("../src/output");
const { isYouTubeUrl } = require("../src/transcript");

const ID = "JWhICz1QR8M";

// Every surface form of the same video must collapse to one id. This value is
// the dedupe key and the note filename, so a form that parses differently
// silently creates a second note for a video already in the vault.
const EQUIVALENT_FORMS = [
  ["watch", `https://www.youtube.com/watch?v=${ID}`],
  ["watch + list", `https://www.youtube.com/watch?v=${ID}&list=PLSCtRzwkECtQ`],
  ["watch + timestamp", `https://www.youtube.com/watch?v=${ID}&t=42s`],
  ["watch + si share tag", `https://www.youtube.com/watch?v=${ID}&si=AbCdEf123`],
  ["watch + every param", `https://www.youtube.com/watch?v=${ID}&list=PL1&index=3&t=9s&si=Xy`],
  ["youtu.be", `https://youtu.be/${ID}`],
  ["youtu.be + si", `https://youtu.be/${ID}?si=AbCdEf123`],
  ["youtu.be + timestamp", `https://youtu.be/${ID}?t=42`],
  ["m.youtube.com", `https://m.youtube.com/watch?v=${ID}`],
  ["music.youtube.com", `https://music.youtube.com/watch?v=${ID}`],
  ["no-www youtube.com", `https://youtube.com/watch?v=${ID}`],
  ["shorts", `https://www.youtube.com/shorts/${ID}`],
  ["shorts + query", `https://www.youtube.com/shorts/${ID}?feature=share`],
  ["embed", `https://www.youtube.com/embed/${ID}`],
  ["live", `https://www.youtube.com/live/${ID}`],
  ["/v/ legacy", `https://www.youtube.com/v/${ID}`],
  ["nocookie embed", `https://www.youtube-nocookie.com/embed/${ID}`],
  ["http scheme", `http://www.youtube.com/watch?v=${ID}`]
];

for (const [name, url] of EQUIVALENT_FORMS) {
  test(`parseVideoId normalizes ${name} to the canonical id`, () => {
    assert.equal(parseVideoId(url), ID, `${url} did not normalize`);
  });
}

test("every equivalent form collapses to exactly one distinct id", () => {
  const ids = new Set(EQUIVALENT_FORMS.map(([, url]) => parseVideoId(url)));
  assert.equal(ids.size, 1, `expected 1 distinct id, got ${[...ids].join(", ")}`);
  assert.deepEqual([...ids], [ID]);
});

test("every equivalent form passes the URL gate", () => {
  for (const [name, url] of EQUIVALENT_FORMS) {
    assert.equal(isYouTubeUrl(url), true, `${name} was rejected: ${url}`);
  }
});

test("parseVideoId returns null for YouTube URLs that name no video", () => {
  // A bare first path segment must not be mistaken for an id.
  assert.equal(parseVideoId("https://www.youtube.com/feed/subscriptions"), null);
  assert.equal(parseVideoId("https://www.youtube.com/@somechannel"), null);
  assert.equal(parseVideoId("https://www.youtube.com/"), null);
  assert.equal(parseVideoId("not a url at all"), null);
});

test("extractVideoId keeps its string contract for existing callers", () => {
  assert.equal(extractVideoId(`https://www.youtube.com/watch?v=${ID}`), ID);
  assert.equal(extractVideoId("https://www.youtube.com/@somechannel"), "unknown-video");
});

test("isYouTubeUrl rejects hostnames that merely contain a YouTube domain", () => {
  // The previous substring check accepted all of these.
  assert.equal(isYouTubeUrl("https://evil-youtube.com.attacker.net/watch?v=x"), false);
  assert.equal(isYouTubeUrl("https://notyoutu.be.evil.net/x"), false);
  assert.equal(isYouTubeUrl("https://youtube.com.phish.io/watch?v=x"), false);
  assert.equal(isYouTubeUrl("https://example.com/watch?v=abc"), false);
});

// These pass only while the implementation parses with new URL() and compares
// .hostname. Any move to string manipulation reopens all four at once.
test("isYouTubeUrl resists the userinfo allowlist bypass", () => {
  // hostname is evil.com; everything before @ is credentials, not host.
  assert.equal(isYouTubeUrl("https://youtube.com@evil.com/watch?v=x"), false);
  assert.equal(isYouTubeUrl("https://user:pass@youtube.com.evil.net/watch?v=x"), false);
});

test("isYouTubeUrl rejects a Cyrillic homograph host", () => {
  // The 'е' is U+0435. new URL() punycodes it to xn--youtub-8of.com, which an
  // ASCII allowlist cannot match.
  assert.equal(isYouTubeUrl("https://youtubе.com/watch?v=x"), false);
});

test("the host gate is never laxer than the id parser", () => {
  // A host the parser would happily read an id from must still be gated.
  const url = "https://foo.youtu.be/JWhICz1QR8M";
  assert.equal(parseVideoId(url), ID);
  assert.equal(isYouTubeUrl(url), false);
});

test("isYouTubeUrl rejects non-http schemes", () => {
  assert.equal(isYouTubeUrl("file:///etc/passwd"), false);
  assert.equal(isYouTubeUrl("javascript:alert(1)"), false);
  assert.equal(isYouTubeUrl("ftp://youtube.com/watch?v=abc"), false);
});

test("isYouTubeUrl is case-insensitive on the hostname", () => {
  assert.equal(isYouTubeUrl(`https://WWW.YouTube.COM/watch?v=${ID}`), true);
});
