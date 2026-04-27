function toTimeLabel(seconds) {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const secs = safeSeconds % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function decodeEntities(value) {
  return value
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function normalizeCueText(text) {
  return decodeEntities(text || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[(music|applause|laughter|sound|silence)[^\]]*\]/gi, " ")
    .replace(/^\s*>+\s*/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeTranscriptSegments(segments) {
  const normalized = [];
  for (const segment of segments || []) {
    const text = normalizeCueText(segment.text);
    if (!text) {
      continue;
    }

    const cue = {
      startSec: Number(segment.startSec) || 0,
      endSec: Number(segment.endSec) || Number(segment.startSec) || 0,
      text
    };
    const previous = normalized.at(-1);
    if (!previous) {
      normalized.push(cue);
      continue;
    }
    if (cue.text === previous.text || previous.text.endsWith(cue.text)) {
      previous.endSec = Math.max(previous.endSec, cue.endSec);
      continue;
    }
    if (cue.text.startsWith(previous.text)) {
      previous.text = cue.text;
      previous.endSec = Math.max(previous.endSec, cue.endSec);
      continue;
    }
    normalized.push(cue);
  }
  return normalized;
}

function countWords(text) {
  return text.split(/\s+/).filter(Boolean).length;
}

function wordsFromText(text) {
  return text.split(/\s+/).filter(Boolean);
}

function createSemanticChunks(segments, options = {}) {
  const targetWords = options.targetWords || 220;
  const overlapWords = options.overlapWords || 50;
  const normalized = normalizeTranscriptSegments(segments);
  const chunks = [];
  let current = [];
  let currentStart = null;
  let currentEnd = null;

  for (const segment of normalized) {
    if (currentStart === null) {
      currentStart = segment.startSec;
    }
    current.push(segment.text);
    currentEnd = segment.endSec;

    if (countWords(current.join(" ")) >= targetWords) {
      const text = current.join(" ").trim();
      chunks.push({
        id: `chunk_${String(chunks.length + 1).padStart(3, "0")}`,
        startSec: currentStart,
        endSec: currentEnd,
        text
      });
      const overlap = wordsFromText(text).slice(-overlapWords).join(" ");
      current = overlap ? [overlap] : [];
      currentStart = currentEnd;
    }
  }

  const finalText = current.join(" ").trim();
  if (finalText && (!chunks.length || countWords(finalText) >= 20)) {
    chunks.push({
      id: `chunk_${String(chunks.length + 1).padStart(3, "0")}`,
      startSec: currentStart || 0,
      endSec: currentEnd || currentStart || 0,
      text: finalText
    });
  }

  return chunks;
}

function isLowSignalText(text) {
  const lowered = text.toLowerCase().trim();
  const fillerOnly = /^(hello|hi|hey|good|wonderful|thanks|thank you|okay|ok|um|uh|so far|everyone|welcome|applause|music)[\s?.!,]*$/i;
  const hasConceptSignal = /(workflow|install|configure|debug|deploy|release|test|validate|architecture|concept|design|state|software|tool|api|browser|database|model|component|system|procedure|guideline|capability|fundamental)/i.test(text);
  return (countWords(lowered) < 25 && !hasConceptSignal) || fillerOnly.test(lowered);
}

function inferTopic(text, index) {
  const lowered = text.toLowerCase();
  if (/(concept|design|fundamental|principle)/.test(lowered)) {
    return "Core Concept";
  }
  if (/(architecture|system|component|state)/.test(lowered)) {
    return "Architecture and State";
  }
  if (/(setup|install|configure)/.test(lowered)) {
    return "Setup and Configuration";
  }
  if (/(debug|error|fix|issue)/.test(lowered)) {
    return "Debugging Workflow";
  }
  if (/(deploy|ship|release)/.test(lowered)) {
    return "Shipping and Delivery";
  }
  if (/(test|validate|assert)/.test(lowered)) {
    return "Testing Strategy";
  }
  return `Core Concept ${index + 1}`;
}

function extractCommands(text) {
  const commandRegex = /`([^`]+)`|((?:npm|node|npx|yt-dlp|ffmpeg|git|whisper|pnpm|yarn|docker|podman)\s+[^\n,.]+)/gi;
  const commands = [];
  for (const match of text.matchAll(commandRegex)) {
    const command = (match[1] || match[2] || "").trim();
    if (command && !commands.includes(command)) {
      commands.push(command);
    }
  }
  return commands;
}

function firstSentences(text, maxSentences) {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((value) => value.trim())
    .filter(Boolean)
    .slice(0, maxSentences);
}

function summarizeChunks(chunks) {
  const selected = chunks.slice(0, 2).map((chunk) => chunk.text.trim());
  return selected.length > 0
    ? selected.map((value) => value.slice(0, 180))
    : ["This tutorial walks through a practical workflow.", "It emphasizes repeatable execution and tool usage."];
}

function extractActionItems(chunks) {
  const actionVerbs = ["build", "test", "validate", "refactor", "ship", "document", "measure", "practice", "apply"];
  const items = [];
  for (const chunk of chunks) {
    for (const sentence of firstSentences(chunk.text, 12)) {
      const lowered = sentence.toLowerCase();
      if (actionVerbs.some((verb) => lowered.includes(verb)) && !isLowSignalText(sentence)) {
        const normalized = sentence.replace(/\s+/g, " ").trim();
        if (normalized && !items.includes(normalized)) {
          items.push(normalized);
        }
      }
      if (items.length >= 6) {
        return items;
      }
    }
  }
  return items.length > 0 ? items : ["Review the extracted concepts and turn one into a practical exercise."];
}

function makeToolRows(segments) {
  const tools = [];
  for (const segment of segments) {
    for (const command of segment.tools || []) {
      if (!tools.some((tool) => tool.command === command)) {
        tools.push({
          tool: command.split(" ")[0],
          command,
          purpose: `Supports ${segment.topic.toLowerCase()}.`
        });
      }
    }
  }
  return tools;
}

function validateSkillModel(model) {
  const errors = [];
  if (!model || typeof model !== "object") {
    throw new Error("Skill model must be an object.");
  }
  for (const key of ["title", "channel"]) {
    if (!model[key] || typeof model[key] !== "string") {
      errors.push(`${key} must be a non-empty string`);
    }
  }
  if (!model.source || typeof model.source.url !== "string") {
    errors.push("source.url must be a string");
  }
  for (const key of ["summary", "segments", "keyWorkflows", "tools", "actionItems"]) {
    if (!Array.isArray(model[key])) {
      errors.push(`${key} must be an array`);
    }
  }
  for (const [index, segment] of (model.segments || []).entries()) {
    for (const key of ["timeRange", "topic", "explained", "whyMatters", "capabilityUplift"]) {
      if (!segment[key] || typeof segment[key] !== "string") {
        errors.push(`segments[${index}].${key} must be a non-empty string`);
      }
    }
    if (!Array.isArray(segment.workflow)) {
      errors.push(`segments[${index}].workflow must be an array`);
    }
    if (!Array.isArray(segment.tools)) {
      errors.push(`segments[${index}].tools must be an array`);
    }
    if ((segment.tools || []).includes("No explicit command")) {
      errors.push(`segments[${index}].tools must not contain placeholder commands`);
    }
  }
  if (errors.length > 0) {
    throw new Error(`Invalid SkillModel v1: ${errors.join("; ")}`);
  }
  return model;
}

function fallbackSegment() {
  return {
    id: "segment_001",
    timeRange: "00:00–02:00",
    topic: "Overview",
    explained: "The transcript did not provide enough concrete detail for segmentation.",
    whyMatters: "A structured plan makes the tutorial actionable.",
    workflow: ["Extract the key task", "Reproduce it locally", "Document the result"],
    capabilityUplift: "Now you can convert video content into actionable workflows.",
    tools: [],
    evidence: []
  };
}

function parseVideoToSkillModel(videoData) {
  const chunks = createSemanticChunks(videoData.transcriptSegments || [])
    .filter((chunk) => !isLowSignalText(chunk.text));
  const parsedSegments = chunks.slice(0, 8).map((chunk, index) => {
    const topic = inferTopic(chunk.text, index);
    const explained = firstSentences(chunk.text, 2).join(" ").slice(0, 320).trim();
    const whyMatters = `This helps reduce friction when applying ${topic.toLowerCase()} in real projects.`;
    const workflowSteps = firstSentences(chunk.text, 5)
      .filter((value) => !isLowSignalText(value))
      .slice(0, 3);

    return {
      id: chunk.id,
      timeRange: `${toTimeLabel(chunk.startSec)}–${toTimeLabel(chunk.endSec || chunk.startSec + 120)}`,
      topic,
      explained,
      whyMatters,
      workflow: workflowSteps.length > 0 ? workflowSteps : ["Review the segment and extract the concrete concept or procedure."],
      capabilityUplift: `Now you can execute ${topic.toLowerCase()} with clearer sequencing and tool awareness.`,
      tools: extractCommands(chunk.text),
      evidence: [chunk.id]
    };
  });

  const effectiveSegments = parsedSegments.length > 0 ? parsedSegments : [fallbackSegment()];
  const workflowSet = effectiveSegments.flatMap((segment) => segment.workflow).slice(0, 6);

  return validateSkillModel({
    version: "skill-model-v1",
    title: videoData.title,
    channel: videoData.channel,
    source: {
      url: videoData.url,
      durationSec: videoData.durationSec,
      published: videoData.published
    },
    summary: summarizeChunks(chunks),
    segments: effectiveSegments,
    keyWorkflows: workflowSet.length > 0 ? workflowSet : ["Reproduce the tutorial in your own environment."],
    tools: makeToolRows(effectiveSegments),
    actionItems: extractActionItems(chunks)
  });
}

module.exports = {
  parseVideoToSkillModel,
  toTimeLabel,
  extractCommands,
  normalizeTranscriptSegments,
  createSemanticChunks,
  validateSkillModel,
  isLowSignalText
};
