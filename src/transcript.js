const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { spawn } = require("node:child_process");

class TranscriptError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "TranscriptError";
    this.code = code;
  }
}

function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
      ...options
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.on("error", (error) => {
      reject(
        new TranscriptError(
          `${command} is not available: ${error.message}`,
          "MISSING_DEPENDENCY"
        )
      );
    });
    child.on("close", (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      reject(
        new TranscriptError(
          `${command} failed with code ${code}: ${stderr || stdout}`,
          "COMMAND_FAILED"
        )
      );
    });
  });
}

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
  "youtu.be",
  "www.youtu.be"
]);

/**
 * Exact hostname match. A substring test accepted attacker-controlled names
 * such as evil-youtube.com.attacker.net, and this gate decides what gets
 * handed to yt-dlp.
 */
function isYouTubeUrl(input) {
  try {
    const url = new URL(input);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return false;
    }
    return YOUTUBE_HOSTS.has(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function parseVttTimestamp(value) {
  const normalized = value.trim().replace(",", ".");
  const parts = normalized.split(":").map(Number);
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return 0;
}

function parseVtt(content) {
  const lines = content.split(/\r?\n/);
  const segments = [];
  let current = null;

  for (const line of lines) {
    if (line.includes("-->")) {
      const [start, end] = line.split("-->").map((item) => item.trim().split(" ")[0]);
      current = {
        startSec: parseVttTimestamp(start),
        endSec: parseVttTimestamp(end),
        text: ""
      };
      continue;
    }
    if (!line.trim()) {
      if (current && current.text.trim()) {
        segments.push({ ...current, text: current.text.trim() });
      }
      current = null;
      continue;
    }
    if (current && !line.startsWith("WEBVTT") && !/^\d+$/.test(line.trim())) {
      current.text = `${current.text} ${line.replace(/<[^>]+>/g, "").trim()}`.trim();
    }
  }

  return segments.filter((segment) => segment.text.length > 0);
}

function splitTextIntoSegments(text) {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((value) => value.trim())
    .filter(Boolean);
  const groups = [];
  const chunkSize = 4;
  for (let index = 0; index < sentences.length; index += chunkSize) {
    const startSec = Math.floor(index / chunkSize) * 120;
    groups.push({
      startSec,
      endSec: startSec + 120,
      text: sentences.slice(index, index + chunkSize).join(" ")
    });
  }
  return groups;
}

function formatDate(value) {
  if (!value || typeof value !== "string" || value.length !== 8) {
    return "Unknown";
  }
  const iso = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  return iso;
}

function normalizeMetadata(json, url) {
  return {
    title: json.title || "Untitled Video",
    channel: json.channel || json.uploader || "Unknown Channel",
    durationSec: Number(json.duration) || 0,
    published: formatDate(json.upload_date),
    url
  };
}

async function readFirstMatchingFile(directory, extension) {
  const files = await fs.readdir(directory);
  const file = files.find((item) => item.endsWith(extension));
  if (!file) {
    return null;
  }
  return path.join(directory, file);
}

async function fetchFromTranscript(url, lang, tempDir, commandRunner, verboseLogger) {
  const subtitlePathPattern = path.join(tempDir, "%(id)s.%(ext)s");
  await commandRunner("yt-dlp", [
    "--skip-download",
    "--write-auto-sub",
    "--sub-langs",
    lang,
    "--sub-format",
    "vtt",
    "--output",
    subtitlePathPattern,
    url
  ]);
  const vttPath = await readFirstMatchingFile(tempDir, ".vtt");
  if (!vttPath) {
    verboseLogger("No VTT subtitle file created.");
    return [];
  }
  const raw = await fs.readFile(vttPath, "utf8");
  return parseVtt(raw);
}

async function fetchFromAudio(url, lang, tempDir, commandRunner) {
  const outputPattern = path.join(tempDir, "audio.%(ext)s");
  await commandRunner("yt-dlp", [
    "--extract-audio",
    "--audio-format",
    "mp3",
    "--output",
    outputPattern,
    url
  ]);
  const files = await fs.readdir(tempDir);
  const audioFile = files.find((item) => item.startsWith("audio."));
  if (!audioFile) {
    throw new TranscriptError("Audio fallback could not produce an audio file.", "AUDIO_FALLBACK_FAILED");
  }

  const audioPath = path.join(tempDir, audioFile);
  await commandRunner("whisper", [
    audioPath,
    "--language",
    lang,
    "--model",
    "base",
    "--output_format",
    "txt",
    "--output_dir",
    tempDir
  ]);

  const transcriptPath = await readFirstMatchingFile(tempDir, ".txt");
  if (!transcriptPath) {
    throw new TranscriptError("Whisper did not produce transcript text.", "AUDIO_FALLBACK_FAILED");
  }

  const text = await fs.readFile(transcriptPath, "utf8");
  return splitTextIntoSegments(text);
}

async function getVideoData(url, options = {}) {
  if (!isYouTubeUrl(url)) {
    throw new TranscriptError("Invalid URL. Please provide a YouTube URL.", "INVALID_URL");
  }

  const lang = options.lang || "en";
  const audioOnly = Boolean(options.audioOnly);
  const verboseLogger = options.verbose ? options.logger || (() => {}) : () => {};
  const commandRunner = options.commandRunner || runCommand;
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "yt-skill-"));

  try {
    const metadataResult = await commandRunner("yt-dlp", [
      "--dump-single-json",
      "--no-warnings",
      "--skip-download",
      url
    ]);
    const metadata = normalizeMetadata(JSON.parse(metadataResult.stdout), url);

    let segments = [];
    if (!audioOnly) {
      verboseLogger("Trying transcript-first extraction...");
      try {
        segments = await fetchFromTranscript(url, lang, tempDir, commandRunner, verboseLogger);
      } catch (error) {
        verboseLogger(`Transcript extraction failed: ${error.message}`);
      }
    }

    if (segments.length === 0) {
      verboseLogger("Using audio fallback extraction...");
      segments = await fetchFromAudio(url, lang, tempDir, commandRunner);
    }

    return {
      ...metadata,
      transcriptSegments: segments
    };
  } catch (error) {
    if (error instanceof TranscriptError) {
      throw error;
    }
    const message = `${error.message || "Unknown extraction error."}`;
    if (/private|unavailable|forbidden/i.test(message)) {
      throw new TranscriptError("Video is private or unavailable.", "VIDEO_UNAVAILABLE");
    }
    throw new TranscriptError(message, "EXTRACTION_FAILED");
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

module.exports = {
  TranscriptError,
  getVideoData,
  isYouTubeUrl,
  parseVtt,
  splitTextIntoSegments,
  runCommand
};
