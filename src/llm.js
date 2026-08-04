const DEFAULT_OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
// Verified against GET /api/v1/models on 2026-08-04 and functionally probed
// for strict-JSON output. Do not edit these from memory — a plausible-looking
// but non-existent id degrades silently to the deterministic parser (F9).
//
// Extraction is the quality-critical, longest-context call: a 38-minute
// transcript is the input. ultra-550b carries 1M context (vs 131k) and
// returned strict JSON in ~4.1s against gpt-oss-20b's ~12.4s.
const DEFAULT_MODEL = "nvidia/nemotron-3-ultra-550b-a55b:free";
// Different vendor on purpose, so one provider's outage cannot fail both legs.
const FALLBACK_MODEL = "openai/gpt-oss-20b:free";
const { createSemanticChunks, toTimeLabel, validateSkillModel } = require("./parser");

function clipText(value, maxLength) {
  if (!value) {
    return "";
  }
  if (value.length <= maxLength) {
    return value;
  }
  return `${value.slice(0, maxLength)}...`;
}

function buildTranscriptContext(transcriptSegments) {
  return createSemanticChunks(transcriptSegments || [])
    .slice(0, 6)
    .map((chunk) => `[${chunk.id} ${toTimeLabel(chunk.startSec)}-${toTimeLabel(chunk.endSec)}] ${chunk.text}`)
    .join("\n");
}

function extractJsonObject(content) {
  const raw = content.trim();
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end === -1) {
    throw new Error("LLM response did not contain JSON.");
  }
  return JSON.parse(raw.slice(start, end + 1));
}

function buildPrompt(videoData, skillModel) {
  const transcriptContext = clipText(
    buildTranscriptContext(videoData.transcriptSegments || []),
    6000
  );

  return [
    "You are augmenting a grounded YouTube skill extraction output.",
    "Return valid JSON only. No markdown, no prose outside JSON.",
    "Generate a creative appendix that infers useful ideas while staying plausible.",
    "JSON schema:",
    '{ "inferredPatterns": string[], "newConcepts": string[], "alternativeWorkflows": string[], "reflectiveSummary": string }',
    "Tag each list item with [Grounded], [Inferred], or [Speculative] at the start.",
    "",
    `Video title: ${videoData.title}`,
    `Channel: ${videoData.channel}`,
    `URL: ${videoData.url}`,
    "",
    "Grounded summary:",
    ...skillModel.summary.map((item) => `- ${item}`),
    "",
    "Grounded key workflows:",
    ...skillModel.keyWorkflows.map((item, index) => `${index + 1}. ${item}`),
    "",
    "Transcript excerpt:",
    transcriptContext
  ].join("\n");
}

function buildExtractionPrompt(videoData, chunks) {
  return [
    "You extract structured skill models from YouTube tutorial transcripts.",
    "Return valid JSON only. No markdown, no prose outside JSON.",
    "",
    "Negative constraints:",
    "- Ignore greetings, conference banter, sponsorships, jokes, filler, repetition, and non-technical speech.",
    "- If a chunk does not contain a concrete workflow, state change, architectural concept, procedure, tool, or capability uplift, omit it.",
    "- Do not invent tools or commands.",
    "- Do not use placeholders such as 'No explicit command'. Empty tool arrays are valid.",
    "",
    "Return this JSON shape:",
    '{ "summary": string[], "segments": [{ "id": string, "timeRange": string, "topic": string, "explained": string, "whyMatters": string, "workflow": string[], "capabilityUplift": string, "tools": string[], "evidence": string[] }], "keyWorkflows": string[], "tools": [{ "tool": string, "command": string, "purpose": string }], "actionItems": string[] }',
    "",
    `Video title: ${videoData.title}`,
    `Channel: ${videoData.channel}`,
    `URL: ${videoData.url}`,
    "",
    "Transcript chunks:",
    JSON.stringify(
      chunks.map((chunk) => ({
        id: chunk.id,
        timeRange: `${toTimeLabel(chunk.startSec)}-${toTimeLabel(chunk.endSec)}`,
        text: clipText(chunk.text, 1600)
      })),
      null,
      2
    )
  ].join("\n");
}

function parseCreativeJson(content) {
  const parsed = extractJsonObject(content);
  const inferredPatterns = Array.isArray(parsed.inferredPatterns)
    ? parsed.inferredPatterns.map((item) => String(item))
    : [];
  const newConcepts = Array.isArray(parsed.newConcepts)
    ? parsed.newConcepts.map((item) => String(item))
    : [];
  const alternativeWorkflows = Array.isArray(parsed.alternativeWorkflows)
    ? parsed.alternativeWorkflows.map((item) => String(item))
    : [];
  const reflectiveSummary = parsed.reflectiveSummary
    ? String(parsed.reflectiveSummary)
    : "";

  if (
    inferredPatterns.length === 0 &&
    newConcepts.length === 0 &&
    alternativeWorkflows.length === 0 &&
    reflectiveSummary.length === 0
  ) {
    throw new Error("LLM JSON did not include creative content.");
  }

  return {
    inferredPatterns,
    newConcepts,
    alternativeWorkflows,
    reflectiveSummary
  };
}

function parseSkillExtractionJson(content, videoData) {
  const parsed = extractJsonObject(content);
  const model = {
    version: "skill-model-v1",
    title: videoData.title,
    channel: videoData.channel,
    source: {
      url: videoData.url,
      durationSec: videoData.durationSec,
      published: videoData.published
    },
    summary: Array.isArray(parsed.summary) ? parsed.summary.map(String).filter(Boolean) : [],
    segments: Array.isArray(parsed.segments)
      ? parsed.segments.map((segment, index) => ({
        id: String(segment.id || `segment_${index + 1}`),
        timeRange: String(segment.timeRange || "00:00-00:00"),
        topic: String(segment.topic || "Untitled Concept"),
        explained: String(segment.explained || ""),
        whyMatters: String(segment.whyMatters || ""),
        workflow: Array.isArray(segment.workflow) ? segment.workflow.map(String).filter(Boolean) : [],
        capabilityUplift: String(segment.capabilityUplift || ""),
        tools: Array.isArray(segment.tools)
          ? segment.tools.map(String).filter((tool) => tool && tool !== "No explicit command")
          : [],
        evidence: Array.isArray(segment.evidence) ? segment.evidence.map(String).filter(Boolean) : []
      }))
      : [],
    keyWorkflows: Array.isArray(parsed.keyWorkflows) ? parsed.keyWorkflows.map(String).filter(Boolean) : [],
    tools: Array.isArray(parsed.tools)
      ? parsed.tools.map((tool) => ({
        tool: String(tool.tool || ""),
        command: String(tool.command || ""),
        purpose: String(tool.purpose || "")
      })).filter((tool) => tool.tool && tool.command && tool.purpose)
      : [],
    actionItems: Array.isArray(parsed.actionItems) ? parsed.actionItems.map(String).filter(Boolean) : []
  };
  if (model.segments.length === 0) {
    throw new Error("LLM extraction returned no useful segments.");
  }
  return validateSkillModel(model);
}

async function requestOpenRouter(prompt, options = {}) {
  const apiKey = options.apiKey || process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return null;
  }

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch implementation unavailable.");
  }

  const models = options.model ? [options.model] : [DEFAULT_MODEL, FALLBACK_MODEL];
  let lastError = null;

  for (const model of models) {
    try {
      const response = await fetchImpl(options.baseUrl || DEFAULT_OPENROUTER_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model,
          temperature: options.temperature ?? 0.2,
          max_tokens: options.maxTokens ?? 2500,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "user",
              content: prompt
            }
          ]
        })
      });

      if (!response.ok) {
        throw new Error(`OpenRouter request failed with status ${response.status} for ${model}.`);
      }

      const payload = await response.json();
      const content = payload?.choices?.[0]?.message?.content;
      if (!content) {
        throw new Error(`OpenRouter returned an empty response for ${model}.`);
      }
      return content;
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError || new Error("OpenRouter request failed.");
}

async function generateSkillModel(videoData, options = {}) {
  const chunks = createSemanticChunks(videoData.transcriptSegments || [])
    .filter((chunk) => chunk.text && chunk.text.trim());
  const selectedChunks = chunks.slice(0, options.maxChunks || 8);
  if (selectedChunks.length === 0) {
    return null;
  }
  const prompt = buildExtractionPrompt(videoData, selectedChunks);
  const extractModel = options.model || process.env.YT_SKILL_EXTRACT_MODEL;
  const content = await requestOpenRouter(prompt, {
    ...options,
    model: extractModel,
    temperature: options.temperature ?? 0.2,
    maxTokens: options.maxTokens ?? 3500
  });
  return content ? parseSkillExtractionJson(content, videoData) : null;
}

async function generateCreativeLog(videoData, skillModel, options = {}) {
  const prompt = buildPrompt(videoData, skillModel);
  const content = await requestOpenRouter(prompt, {
    ...options,
    temperature: options.temperature ?? 0.9,
    maxTokens: options.maxTokens ?? 500
  });
  return content ? parseCreativeJson(content) : null;
}

module.exports = {
  generateSkillModel,
  generateCreativeLog,
  parseSkillExtractionJson,
  parseCreativeJson,
  buildPrompt,
  buildExtractionPrompt,
  requestOpenRouter,
  extractJsonObject,
  DEFAULT_MODEL,
  FALLBACK_MODEL
};
