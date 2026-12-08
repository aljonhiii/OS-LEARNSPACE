import fs from 'fs';
import os from 'os';
import { spawn } from 'child_process';
import { buildStructuredDocFromRawText, estimateTokens } from './pdfExtractor.js';
import {
  selectContextForLesson,
  buildQuizChunkBatches,
  formatChunksForPrompt,
  verifyAndDeduplicateQuizQuestions,
  verifyLessonSectionsGrounding
} from './retrievalEngine.js';

const DEFAULT_OLLAMA_URL = (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
const DEFAULT_TIMEOUT_MS = parseInt(process.env.OLLAMA_TIMEOUT_MS || '180000', 10);
const DEFAULT_KEEP_ALIVE = process.env.OLLAMA_KEEP_ALIVE || '5m';
const WSL_CURL_EXE = '/mnt/c/Windows/System32/curl.exe';

// Optimal CPU thread count for local ggml inference (avoids hyperthreading contention)
const CPU_CORES = Math.max(2, os.cpus()?.length || 4);
const OPTIMAL_THREADS = parseInt(
  process.env.OLLAMA_NUM_THREAD || String(Math.min(8, Math.max(4, Math.floor(CPU_CORES * 0.75)))),
  10
);

let cachedTransport = null; // 'native' | 'wsl-curl'

function hasWslCurlBridge() {
  return fs.existsSync(WSL_CURL_EXE);
}

/**
 * Right-sizes `num_ctx` dynamically per call so 1.5B models avoid KV-cache RAM bloat and attention dilution.
 */
function computeOptimalNumCtx(systemPrompt, userPrompt, numPredict, maxCtxCap = 4096) {
  const promptTok = estimateTokens(systemPrompt) + estimateTokens(userPrompt) + 128;
  const needed = promptTok + numPredict + 192;
  const rounded = Math.ceil(needed / 512) * 512;
  return Math.min(maxCtxCap, Math.max(1536, rounded));
}

/**
 * Executes a standard JSON HTTP request against Windows host Ollama via curl.exe under WSL2 NAT.
 */
function requestViaWslCurl(endpointPath, { method = 'GET', body = null, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const url = `${DEFAULT_OLLAMA_URL}${endpointPath}`;
    const timeoutSec = Math.max(5, Math.ceil(timeoutMs / 1000));
    const args = ['-sS', '--max-time', String(timeoutSec), '-X', method];

    if (body !== null) {
      args.push('-H', 'Content-Type: application/json', '--data-binary', '@-');
    }
    args.push(url);

    const child = spawn(WSL_CURL_EXE, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Ollama request timed out after ${timeoutSec}s.`));
    }, timeoutMs + 2000);

    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        return reject(new Error(stderr.trim() || `Windows Ollama curl exited with code ${code}`));
      }
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error(`Invalid JSON from Ollama API: ${stdout.slice(0, 200)}`));
      }
    });

    if (body !== null) {
      child.stdin.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    child.stdin.end();
  });
}

/**
 * Executes a streaming NDJSON `/api/chat` call via WSL `curl.exe -sSN --no-buffer` so tokens stream live.
 */
function streamChatViaWslCurl(body, { timeoutMs = DEFAULT_TIMEOUT_MS, onToken = null } = {}) {
  return new Promise((resolve, reject) => {
    const url = `${DEFAULT_OLLAMA_URL}/api/chat`;
    const timeoutSec = Math.max(10, Math.ceil(timeoutMs / 1000));
    const args = ['-sSN', '--no-buffer', '--max-time', String(timeoutSec), '-X', 'POST', '-H', 'Content-Type: application/json', '--data-binary', '@-', url];

    const child = spawn(WSL_CURL_EXE, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let lineBuffer = '';
    let stderr = '';
    let fullContent = '';
    let tokenCount = 0;
    let finalMeta = null;
    const startedAt = Date.now();

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Ollama stream timed out after ${timeoutSec}s.`));
    }, timeoutMs + 2000);

    const processLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const obj = JSON.parse(trimmed);
        if (obj.error) {
          stderr = obj.error;
          return;
        }
        const delta = obj?.message?.content || obj?.response || '';
        if (delta) {
          fullContent += delta;
          tokenCount++;
          if (onToken && (tokenCount === 1 || tokenCount % 12 === 0)) {
            onToken({ tokens: tokenCount, elapsedMs: Date.now() - startedAt });
          }
        }
        if (obj.done) {
          finalMeta = obj;
        }
      } catch {
        // wait for full NDJSON line
      }
    };

    child.stdout.on('data', (chunk) => {
      lineBuffer += chunk.toString('utf8');
      const lines = lineBuffer.split('\n');
      lineBuffer = lines.pop() || '';
      for (const l of lines) processLine(l);
    });

    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (lineBuffer.trim()) processLine(lineBuffer);
      if (code !== 0) {
        return reject(new Error(stderr.trim() || `Ollama stream exited with code ${code}`));
      }
      if (!fullContent && stderr) {
        return reject(new Error(stderr.trim()));
      }
      resolve({
        content: fullContent,
        metrics: extractOllamaMetrics(finalMeta, Date.now() - startedAt)
      });
    });

    child.stdin.write(JSON.stringify({ ...body, stream: true }));
    child.stdin.end();
  });
}

async function streamChatViaNativeFetch(body, { timeoutMs = DEFAULT_TIMEOUT_MS, onToken = null } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  try {
    const res = await fetch(`${DEFAULT_OLLAMA_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, stream: true }),
      signal: controller.signal
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Ollama HTTP ${res.status}: ${errText.slice(0, 200)}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullContent = '';
    let tokenCount = 0;
    let finalMeta = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const obj = JSON.parse(trimmed);
          const delta = obj?.message?.content || obj?.response || '';
          if (delta) {
            fullContent += delta;
            tokenCount++;
            if (onToken && (tokenCount === 1 || tokenCount % 12 === 0)) {
              onToken({ tokens: tokenCount, elapsedMs: Date.now() - startedAt });
            }
          }
          if (obj.done) finalMeta = obj;
        } catch {
          // ignore partial fragment
        }
      }
    }

    return {
      content: fullContent,
      metrics: extractOllamaMetrics(finalMeta, Date.now() - startedAt)
    };
  } finally {
    clearTimeout(timer);
  }
}

function extractOllamaMetrics(meta, wallMs) {
  const promptTokens = meta?.prompt_eval_count || 0;
  const evalTokens = meta?.eval_count || 0;
  const evalSec = (meta?.eval_duration || 0) / 1e9;
  const promptSec = (meta?.prompt_eval_duration || 0) / 1e9;
  return {
    wallMs,
    promptTokens,
    evalTokens,
    promptMs: Math.round(promptSec * 1000),
    evalMs: Math.round(evalSec * 1000),
    tokensPerSec: evalSec > 0 ? Math.round((evalTokens / evalSec) * 10) / 10 : null,
    doneReason: meta?.done_reason || 'stop'
  };
}

async function requestViaNativeFetch(endpointPath, { method = 'GET', body = null, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${DEFAULT_OLLAMA_URL}${endpointPath}`, {
      method,
      headers: body !== null ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Ollama HTTP ${res.status}: ${errText.slice(0, 200)}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function ollamaRequest(endpointPath, options = {}) {
  if (cachedTransport === 'wsl-curl') {
    return requestViaWslCurl(endpointPath, options);
  }
  try {
    const data = await requestViaNativeFetch(endpointPath, options);
    cachedTransport = 'native';
    return data;
  } catch (nativeErr) {
    if (hasWslCurlBridge()) {
      try {
        const data = await requestViaWslCurl(endpointPath, options);
        cachedTransport = 'wsl-curl';
        return data;
      } catch (wslErr) {
        throw new Error(`Ollama is unreachable at ${DEFAULT_OLLAMA_URL} (native: ${nativeErr.message}; WSL bridge: ${wslErr.message}). Ensure Ollama is running locally.`);
      }
    }
    throw new Error(`Ollama is unreachable at ${DEFAULT_OLLAMA_URL}: ${nativeErr.message}. Ensure Ollama is running locally.`);
  }
}

async function ollamaStreamChat(body, options = {}) {
  if (cachedTransport === 'wsl-curl') {
    return streamChatViaWslCurl(body, options);
  }
  try {
    const res = await streamChatViaNativeFetch(body, options);
    cachedTransport = 'native';
    return res;
  } catch (nativeErr) {
    if (hasWslCurlBridge()) {
      const res = await streamChatViaWslCurl(body, options);
      cachedTransport = 'wsl-curl';
      return res;
    }
    throw nativeErr;
  }
}

/**
 * Inspects locally installed Ollama models, active RAM footprint, and optional local embedding models.
 */
export async function getOllamaStatus() {
  try {
    const data = await ollamaRequest('/api/tags', { method: 'GET', timeoutMs: 8000 });
    const models = (data?.models || []).map((m) => ({
      name: m.name,
      size: m.size,
      parameterSize: m.details?.parameter_size || '',
      family: m.details?.family || '',
      quantization: m.details?.quantization_level || '',
      contextLength: m.details?.context_length || null
    }));

    const embeddingModel = models.find((m) => /embed|bge|minilm/i.test(m.name))?.name || null;
    const chatModels = models.filter((m) => !/embed|minilm/i.test(m.name));
    const envModel = process.env.OLLAMA_MODEL;
    const preferred =
      chatModels.find((m) => m.name === envModel)?.name ||
      models.find((m) => m.name === envModel)?.name ||
      chatModels[0]?.name ||
      models[0]?.name ||
      null;

    return {
      available: true,
      transport: cachedTransport || 'native',
      endpoint: DEFAULT_OLLAMA_URL,
      models,
      defaultModel: preferred,
      embeddingModel,
      optimizationProfile: {
        numThread: OPTIMAL_THREADS,
        keepAlive: DEFAULT_KEEP_ALIVE,
        dynamicContextWindow: true,
        streamingEnabled: true
      }
    };
  } catch (err) {
    return {
      available: false,
      transport: null,
      endpoint: DEFAULT_OLLAMA_URL,
      models: [],
      defaultModel: null,
      embeddingModel: null,
      error: err.message
    };
  }
}

async function resolveModelName(requestedModel) {
  const status = await getOllamaStatus();
  if (!status.available) {
    throw new Error(status.error || 'Local Ollama service is not running. Start Ollama and retry.');
  }
  if (status.models.length === 0) {
    throw new Error('Ollama is running, but no models are installed. Pull a model (e.g. `ollama pull qwen2.5:1.5b`) and retry.');
  }
  if (requestedModel && status.models.some((m) => m.name === requestedModel)) {
    return requestedModel;
  }
  return status.defaultModel || status.models[0].name;
}

/**
 * Escapes raw unescaped control characters (newlines/tabs) inside JSON string literals.
 */
function escapeRawControlCharsInStrings(input) {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === '\\') {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        out += ch;
        inString = false;
      } else if (ch === '\n') {
        out += '\\n';
      } else if (ch === '\r') {
        out += '\\r';
      } else if (ch === '\t') {
        out += '\\t';
      } else if (ch.charCodeAt(0) < 0x20) {
        out += ' ';
      } else {
        out += ch;
      }
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }
  return out;
}

/**
 * Token-aware JSON repair for small-LLM outputs:
 * - Missing commas between adjacent array items or object properties
 * - Trailing commas before `]` or `}`
 * - Unescaped interior double quotes inside string literals
 * - Truncated strings / arrays / objects when hitting num_predict
 */
function repairMalformedJson(raw) {
  let text = escapeRawControlCharsInStrings(String(raw || '').trim());
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();

  const firstBrace = text.indexOf('{');
  if (firstBrace === -1) return text;
  text = text.slice(firstBrace);

  const tokens = [];
  let i = 0;
  const len = text.length;

  while (i < len) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }
    if (ch === '{' || ch === '}' || ch === '[' || ch === ']' || ch === ':' || ch === ',') {
      tokens.push({ type: ch, raw: ch });
      i++;
      continue;
    }

    if (ch === '"') {
      let j = i + 1;
      let esc = false;
      let closed = false;
      let strContent = '"';
      while (j < len) {
        const c = text[j];
        if (esc) {
          strContent += c;
          esc = false;
        } else if (c === '\\') {
          strContent += c;
          esc = true;
        } else if (c === '"') {
          let k = j + 1;
          while (k < len && (text[k] === ' ' || text[k] === '\t' || text[k] === '\r' || text[k] === '\n')) {
            k++;
          }
          const nextNonWs = k < len ? text[k] : '';
          const isValidTerminator =
            nextNonWs === '' ||
            nextNonWs === ',' ||
            nextNonWs === '}' ||
            nextNonWs === ']' ||
            nextNonWs === ':' ||
            nextNonWs === '{' ||
            nextNonWs === '[' ||
            (nextNonWs === '"' && text.slice(j + 1, k).includes('\n'));

          if (isValidTerminator) {
            strContent += '"';
            closed = true;
            j++;
            break;
          } else {
            strContent += '\\"';
          }
        } else {
          strContent += c;
        }
        j++;
      }
      if (closed) {
        tokens.push({ type: 'string', raw: strContent });
      } else {
        break;
      }
      i = j;
      continue;
    }

    const rest = text.slice(i);
    const primMatch = rest.match(/^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)\b/);
    if (primMatch) {
      tokens.push({ type: 'primitive', raw: primMatch[0] });
      i += primMatch[0].length;
      continue;
    }

    if (len - i <= 8) break;
    i++;
  }

  const fixed = [];
  const containerStack = [];
  const isValueEnd = (t) => t && (t.type === 'string' || t.type === 'primitive' || t.type === '}' || t.type === ']');
  const isValueStart = (t) => t && (t.type === 'string' || t.type === 'primitive' || t.type === '{' || t.type === '[');

  for (let idx = 0; idx < tokens.length; idx++) {
    const tok = tokens[idx];
    const prev = fixed[fixed.length - 1];
    const next = tokens[idx + 1];
    const container = containerStack[containerStack.length - 1];

    if (tok.type === ',') {
      if (!prev || prev.type === ',' || prev.type === '{' || prev.type === '[' || prev.type === ':') continue;
      if (!next || next.type === '}' || next.type === ']') continue;
    }

    if (isValueEnd(prev) && isValueStart(tok)) {
      if (container === '[') {
        fixed.push({ type: ',', raw: ',' });
      } else if (container === '{' && tok.type === 'string' && next?.type === ':') {
        fixed.push({ type: ',', raw: ',' });
      }
    }

    fixed.push(tok);
    if (tok.type === '{' || tok.type === '[') containerStack.push(tok.type);
    else if (tok.type === '}' || tok.type === ']') containerStack.pop();
  }

  while (fixed.length > 0) {
    const last = fixed[fixed.length - 1];
    const secondLast = fixed[fixed.length - 2];
    const openDepth = [];
    for (const t of fixed) {
      if (t.type === '{' || t.type === '[') openDepth.push(t.type);
      else if (t.type === '}' || t.type === ']') openDepth.pop();
    }
    const top = openDepth[openDepth.length - 1];

    if (last.type === ',' || last.type === ':') {
      fixed.pop();
      continue;
    }
    if (top === '{' && last.type === 'string' && (!secondLast || secondLast.type === '{' || secondLast.type === ',')) {
      fixed.pop();
      continue;
    }
    break;
  }

  const unclosed = [];
  for (const t of fixed) {
    if (t.type === '{' || t.type === '[') unclosed.push(t.type);
    else if (t.type === '}' || t.type === ']') unclosed.pop();
  }
  while (unclosed.length > 0) {
    const opener = unclosed.pop();
    fixed.push(opener === '{' ? { type: '}', raw: '}' } : { type: ']', raw: ']' });
  }

  return fixed.map((t) => t.raw).join('');
}

export function safeParseJson(rawText) {
  if (!rawText) throw new Error('Ollama returned an empty response. Please try regenerating.');
  const trimmed = String(rawText).trim();

  try { return JSON.parse(trimmed); } catch { /* next pass */ }

  const unfenced = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try { return JSON.parse(unfenced); } catch { /* next pass */ }

  const repaired = repairMalformedJson(unfenced);
  try {
    return JSON.parse(repaired);
  } catch {
    const start = unfenced.indexOf('{');
    const end = unfenced.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(repairMalformedJson(unfenced.slice(start, end + 1)));
      } catch {
        // fall through
      }
    }
    throw new Error('Local Ollama returned incomplete structured JSON. Click Regenerate to retry.');
  }
}

/**
 * Executes a single focused streaming JSON chat call with dynamic `num_ctx`, 1.5B factual sampling, and 1 retry.
 */
async function streamJsonCall({
  model,
  schema,
  systemPrompt,
  userPrompt,
  temperature = 0.15,
  numPredict = 1400,
  maxCtxCap = 4096,
  onToken = null
}) {
  const numCtx = computeOptimalNumCtx(systemPrompt, userPrompt, numPredict, maxCtxCap);

  const attempts = [
    { temp: temperature, extra: '' },
    { temp: 0.1, extra: '\nOutput compact valid JSON only. Keep every field concise.' }
  ];

  let lastErr = null;
  for (let idx = 0; idx < attempts.length; idx++) {
    const cfg = attempts[idx];
    const { content, metrics } = await ollamaStreamChat(
      {
        model,
        format: schema,
        keep_alive: DEFAULT_KEEP_ALIVE,
        options: {
          temperature: cfg.temp,
          top_p: 0.85,
          top_k: 30,
          repeat_penalty: 1.08,
          num_ctx: numCtx,
          num_predict: numPredict,
          num_thread: OPTIMAL_THREADS
        },
        messages: [
          { role: 'system', content: systemPrompt + cfg.extra },
          { role: 'user', content: userPrompt }
        ]
      },
      { timeoutMs: DEFAULT_TIMEOUT_MS, onToken }
    );

    try {
      const parsed = safeParseJson(content);
      if (parsed && typeof parsed === 'object') {
        return { parsed, metrics: { ...metrics, numCtx } };
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Local Ollama failed to return valid JSON.');
}

/**
 * Generates a structured, source-referenced lesson + optional presentation slides optimized for 1.5B models.
 * Uses a focused 2-stage sequential pipeline:
 *   Stage 1: Structured topics, subtopics, explanations, key concepts, and `[p. X]` source citations
 *   Stage 2 (optional): Compact presentation slides synthesized cleanly from verified Stage 1 sections
 */
export async function generateLessonWithOllama({
  text,
  extractedDoc = null,
  sourceName = 'Uploaded Document',
  model,
  includeSlides = true,
  customInstructions = '',
  onProgress = null
}) {
  const emit = (stage, percent, message) => {
    if (typeof onProgress === 'function') onProgress({ stage, percent, message });
  };

  const selectedModel = await resolveModelName(model);
  const doc = extractedDoc?.chunks?.length ? extractedDoc : buildStructuredDocFromRawText(text || '');

  emit('retrieving', 18, `Indexing ${doc.chunks.length} structured chunks across ${doc.pageCount} page(s)...`);

  // Context budget tailored for 1.5B attention quality (~1450 tokens covering ALL major sections/pages!)
  const { selectedChunks, formattedContext, totalEstTokens, coveragePages } = selectContextForLesson(doc.chunks, {
    maxTokens: 1450,
    customInstructions
  });

  // Stage 1: Compact, flat JSON schema with explicit field descriptions (per llm-structured-output skill)
  const stage1Schema = {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'Concise descriptive lesson title derived from the source' },
      description: { type: 'string', description: '1-2 sentence overview of the lesson' },
      estimated_minutes: { type: 'integer', description: 'Estimated student study time in minutes (15-60)' },
      learning_objectives: {
        type: 'array',
        description: '3 to 4 concrete measurable learning objectives',
        items: { type: 'string' }
      },
      sections: {
        type: 'array',
        description: '3 to 6 ordered lesson topics covering the whole document with page numbers',
        items: {
          type: 'object',
          properties: {
            heading: { type: 'string', description: 'Main topic heading' },
            subtopics: { type: 'array', description: '1-3 subtopic labels covered in this section', items: { type: 'string' } },
            explanation: { type: 'string', description: 'Clear 2 sentence factual explanation grounded strictly in the source' },
            key_points: { type: 'array', description: '3 concise slide-ready bullets (<=15 words each) preserving exact source terms', items: { type: 'string' } },
            key_takeaway: { type: 'string', description: 'One crisp takeaway sentence for the teaching slide' },
            source_pages: { type: 'array', description: 'Exact integer page numbers from [p. X] markers', items: { type: 'integer' } }
          },
          required: ['heading', 'explanation', 'key_points', 'key_takeaway', 'source_pages']
        }
      },
      key_concepts: {
        type: 'array',
        description: '3 to 5 essential terms and exact definitions from the source',
        items: {
          type: 'object',
          properties: {
            term: { type: 'string' },
            definition: { type: 'string' }
          },
          required: ['term', 'definition']
        }
      }
    },
    required: ['title', 'description', 'estimated_minutes', 'learning_objectives', 'sections', 'key_concepts']
  };

  const targetSectionCount = Math.min(6, Math.max(3, Math.min(doc.pageCount, selectedChunks.length)));

  const stage1System = [
    'You are an instructional designer converting source readings into structured university lessons.',
    'RULES:',
    '1. Use ONLY facts, definitions, and tables explicitly present in the provided source excerpts.',
    '2. Never invent statistics, formulas, or concepts not in the source.',
    `3. Organize into ${targetSectionCount} concise sections covering ALL source excerpts (include subtopics and exact integer source_pages from the [p. X] markers).`,
    '4. Keep each explanation clear and focused (2-3 sentences) and each bullet concise (<=18 words).',
    '5. Output compact valid JSON matching the schema.'
  ].join('\n');

  const stage1User = [
    `Source: ${sourceName} (${doc.pageCount} pages; excerpts from pages ${coveragePages.join(', ')})`,
    customInstructions ? `Teacher focus: ${customInstructions}` : '',
    '',
    'SOURCE EXCERPTS:',
    formattedContext,
    '',
    'Generate the grounded structured lesson JSON now.'
  ].filter(Boolean).join('\n');

  emit('generating_lesson', 30, `Generating grounded lesson sections with ${selectedModel}...`);

  const stage1 = await streamJsonCall({
    model: selectedModel,
    schema: stage1Schema,
    systemPrompt: stage1System,
    userPrompt: stage1User,
    temperature: 0.15,
    numPredict: 1350,
    maxCtxCap: 3584,
    onToken: ({ tokens }) => {
      const pct = Math.min(68, 30 + Math.round((tokens / 950) * 38));
      emit('generating_lesson', pct, `Drafting lesson topics & source citations (${tokens} tokens)...`);
    }
  });

  const parsed = stage1.parsed;
  const rawSections = Array.isArray(parsed.sections)
    ? parsed.sections.filter((s) => s && (String(s.heading || '').trim() || String(s.explanation || '').trim()))
    : [];

  const normalizedSections = rawSections.length > 0
    ? rawSections.map((s, idx) => ({
        heading: String(s.heading || `Topic ${idx + 1}`).trim(),
        subtopics: Array.isArray(s.subtopics) ? s.subtopics.map((st) => String(st).trim()).filter(Boolean).slice(0, 4) : [],
        explanation: String(s.explanation || s.summary || '').trim(),
        key_points: Array.isArray(s.key_points) ? s.key_points.map((k) => String(k).trim()).filter(Boolean).slice(0, 5) : [],
        key_takeaway: String(s.key_takeaway || '').trim(),
        source_pages: Array.isArray(s.source_pages) ? s.source_pages : []
      }))
    : selectedChunks.slice(0, 4).map((c) => ({
        heading: c.heading,
        subtopics: [],
        explanation: c.text.slice(0, 320),
        key_points: [],
        source_pages: [c.pageStart]
      }));

  // Programmatic grounding & page-citation verification!
  const { sections: verifiedSections, avgGroundingScore } = verifyLessonSectionsGrounding(
    normalizedSections,
    doc.chunks,
    doc.text
  );

  const keyConcepts = Array.isArray(parsed.key_concepts)
    ? parsed.key_concepts
        .filter((c) => c?.term && c?.definition)
        .map((c) => ({ term: String(c.term).trim(), definition: String(c.definition).trim() }))
        .slice(0, 6)
    : [];

  const learningObjectives = Array.isArray(parsed.learning_objectives) && parsed.learning_objectives.length > 0
    ? parsed.learning_objectives.map((o) => String(o).trim()).filter(Boolean).slice(0, 5)
    : verifiedSections.slice(0, 4).map((s) => `Explain ${s.heading}`);

  // Build rich Markdown lesson body with headings, subtopics, tables (if detected), and explicit source page citations
  const markdownParts = [];
  verifiedSections.forEach((sec, idx) => {
    const pageLabel = sec.source_pages?.length
      ? ` *(Source: ${sec.source_pages.length === 1 ? `Page ${sec.source_pages[0]}` : `Pages ${sec.source_pages.join(', ')}`})*`
      : '';
    markdownParts.push(`### ${idx + 1}. ${sec.heading}${pageLabel}`);
    if (sec.subtopics?.length > 0) {
      markdownParts.push(`**Subtopics:** ${sec.subtopics.join(' • ')}`);
    }
    if (sec.explanation) {
      markdownParts.push(sec.explanation);
    }
    if (sec.key_points.length > 0) {
      markdownParts.push(sec.key_points.map((pt) => `- ${pt}`).join('\n'));
    }
  });

  if (doc.tables?.length > 0) {
    const firstTable = doc.tables[0];
    markdownParts.push(`### Reference Data Table *(Source: Page ${firstTable.page})*`);
    markdownParts.push(firstTable.markdown);
  }

  if (keyConcepts.length > 0) {
    markdownParts.push('### Key Concepts & Terminology');
    markdownParts.push(keyConcepts.map((c) => `- **${c.term}**: ${c.definition}`).join('\n'));
  }

  // Stage 2: Project presentation-ready slides directly from verified Stage 1 sections
  // (keeps slides 100% synchronized with source-grounded topics and cuts CPU latency in half on 1.5B models!)
  let slides = [];
  let stage2Metrics = null;
  const presentationSuitable = Boolean(includeSlides && verifiedSections.length >= 1);

  if (presentationSuitable) {
    emit('generating_slides', 78, 'Assembling presentation-ready slides from verified source topics...');
    const hasRichBullets = verifiedSections.every((s) => Array.isArray(s.key_points) && s.key_points.length >= 2);

    if (hasRichBullets) {
      slides = verifiedSections.slice(0, 6).map((s) => {
        const firstSentence = String(s.explanation || '').split(/(?<=[.!?])\s+/)[0] || s.heading;
        const pageTag = s.source_pages?.length ? `Source: Page ${s.source_pages.join(', ')}` : 'Source document';
        return {
          title: s.heading.replace(/\.$/, '').slice(0, 80),
          bullets: s.key_points.slice(0, 4),
          key_takeaway: (s.key_takeaway || firstSentence).slice(0, 180),
          speaker_notes: `${s.explanation} (${pageTag})`.trim(),
          source_pages: s.source_pages
        };
      });
    } else {
      // Fallback micro-call only when Stage 1 omitted slide bullets
      const slideSchema = {
        type: 'object',
        properties: {
          slides: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                bullets: { type: 'array', items: { type: 'string' } },
                key_takeaway: { type: 'string' },
                speaker_notes: { type: 'string' }
              },
              required: ['title', 'bullets', 'key_takeaway']
            }
          }
        },
        required: ['slides']
      };
      const compactSectionsSummary = verifiedSections.slice(0, 6).map((s, idx) =>
        `${idx + 1}. ${s.heading} [p. ${s.source_pages.join(',')}]: ${s.explanation}`
      ).join('\n');
      try {
        const stage2 = await streamJsonCall({
          model: selectedModel,
          schema: slideSchema,
          systemPrompt: 'Convert these verified topics into concise slides (3 bullets + 1 key_takeaway). Output compact valid JSON.',
          userPrompt: `Lesson: ${parsed.title || sourceName}\n\n${compactSectionsSummary}`,
          temperature: 0.15,
          numPredict: 550,
          maxCtxCap: 2048
        });
        stage2Metrics = stage2.metrics;
        slides = (stage2.parsed?.slides || [])
          .filter((sl) => sl && sl.title)
          .slice(0, 6)
          .map((sl, idx) => ({
            title: String(sl.title).trim().replace(/\.$/, ''),
            bullets: Array.isArray(sl.bullets) ? sl.bullets.map((b) => String(b).trim()).filter(Boolean).slice(0, 4) : [],
            key_takeaway: String(sl.key_takeaway || '').trim(),
            speaker_notes: String(sl.speaker_notes || '').trim(),
            source_pages: verifiedSections[idx]?.source_pages || [1]
          }));
      } catch {
        slides = verifiedSections.slice(0, 6).map((s) => ({
          title: s.heading.replace(/\.$/, ''),
          bullets: s.key_points.length > 0 ? s.key_points.slice(0, 4) : [s.explanation.slice(0, 150)],
          key_takeaway: s.explanation.split(/(?<=[.!?])\s+/)[0] || s.heading,
          speaker_notes: `Explain ${s.heading} (Source: Page ${s.source_pages.join(', ')}).`,
          source_pages: s.source_pages
        }));
      }
    }
  }

  emit('validating', 92, 'Finalizing lesson verification and PowerPoint deck...');

  return {
    model: selectedModel,
    title: String(parsed.title || sourceName.replace(/\.[^.]+$/, '')).trim(),
    description: String(parsed.description || verifiedSections[0]?.explanation?.slice(0, 180) || '').trim(),
    estimated_minutes: Math.min(180, Math.max(10, parseInt(parsed.estimated_minutes, 10) || 25)),
    learning_objectives: learningObjectives,
    sections: verifiedSections,
    key_concepts: keyConcepts,
    content: markdownParts.join('\n\n'),
    presentation_suitable: presentationSuitable,
    presentation_reason: presentationSuitable
      ? `Structured across ${verifiedSections.length} source-grounded topics spanning pages ${coveragePages.join(', ')}.`
      : 'Slide generation was not requested.',
    slides: presentationSuitable ? slides : [],
    grounding: {
      avgGroundingScore,
      coveragePages,
      chunksUsed: selectedChunks.length,
      totalChunks: doc.chunks.length,
      promptEstTokens: totalEstTokens
    },
    telemetry: {
      stage1: stage1.metrics,
      stage2: stage2Metrics,
      totalTokensPerSec: stage1.metrics?.tokensPerSec || null
    }
  };
}

function normalizeQuizQuestion(q, fallbackType, allowedTypes) {
  const qType = allowedTypes.includes(q.question_type) ? q.question_type : fallbackType;
  const textVal = String(q.question_text || '').trim();
  const explanation = String(q.explanation || 'Derived directly from the uploaded course document.').trim();
  const pts = Math.max(1, parseInt(q.points, 10) || 10);
  const sourcePage = parseInt(q.source_page, 10) || null;

  if (qType === 'true_false') {
    let truthy = true;
    if (Array.isArray(q.choices) && q.choices.length >= 2) {
      const trueOpt = q.choices.find((c) => /^true$/i.test(String(c.text || '').trim()));
      const falseOpt = q.choices.find((c) => /^false$/i.test(String(c.text || '').trim()));
      if (trueOpt) truthy = Boolean(trueOpt.isCorrect);
      else if (falseOpt) truthy = !Boolean(falseOpt.isCorrect);
    } else if (q.correct_answer !== undefined) {
      truthy = !/^false$/i.test(String(q.correct_answer).trim());
    }
    return {
      question_type: 'true_false',
      question_text: textVal,
      points: pts,
      explanation,
      source_page: sourcePage,
      correct_answer: truthy ? 'True' : 'False',
      choices: [
        { text: 'True', isCorrect: truthy },
        { text: 'False', isCorrect: !truthy }
      ]
    };
  }

  if (qType === 'identification') {
    let answer = String(q.correct_answer || '').trim();
    if (!answer && Array.isArray(q.choices)) {
      answer = String(q.choices.find((c) => c.isCorrect)?.text || q.choices[0]?.text || '').trim();
    }
    return {
      question_type: 'identification',
      question_text: textVal,
      points: pts,
      explanation,
      source_page: sourcePage,
      correct_answer: answer || 'Key Term',
      choices: []
    };
  }

  // multiple_choice: deduplicate choices, ensure correct_answer is preserved, and enforce exactly 1 correct answer
  const seenChoice = new Set();
  const explicitAnswer = String(q.correct_answer || '').trim();
  let choices = Array.isArray(q.choices)
    ? q.choices
        .filter((c) => c && String(c.text || '').trim())
        .map((c) => ({ text: String(c.text).trim(), isCorrect: Boolean(c.isCorrect) }))
        .filter((c) => {
          const k = c.text.toLowerCase();
          if (seenChoice.has(k)) return false;
          seenChoice.add(k);
          return true;
        })
        .slice(0, 4)
    : [];

  // Never lose an explicit correct_answer if the 1.5B model omitted choices or missed it in choices
  if (explicitAnswer && !choices.some((c) => c.text.toLowerCase() === explicitAnswer.toLowerCase())) {
    if (choices.length >= 4) {
      choices[0] = { text: explicitAnswer, isCorrect: true };
    } else {
      choices.unshift({ text: explicitAnswer, isCorrect: true });
    }
  }

  while (choices.length < 4) {
    choices.push({ text: `None of the above${choices.length > 0 ? ` (${choices.length + 1})` : ''}`, isCorrect: false });
  }

  const correctIndices = choices.map((c, i) => (c.isCorrect ? i : -1)).filter((i) => i !== -1);
  if (correctIndices.length === 0) {
    const matchIdx = choices.findIndex((c) => c.text.toLowerCase() === String(q.correct_answer || '').trim().toLowerCase());
    choices[matchIdx >= 0 ? matchIdx : 0].isCorrect = true;
  } else if (correctIndices.length > 1) {
    const keep = correctIndices[0];
    choices = choices.map((c, i) => ({ ...c, isCorrect: i === keep }));
  }

  const correctText = choices.find((c) => c.isCorrect)?.text || '';
  return {
    question_type: 'multiple_choice',
    question_text: textVal,
    points: pts,
    explanation,
    source_page: sourcePage,
    correct_answer: correctText,
    choices
  };
}

/**
 * Generates grounded, non-duplicate, page-cited quiz questions via chunk-targeted sequential batching
 * optimized for 1.5B models, followed by programmatic answer verification & deduplication.
 */
export async function generateQuizWithOllama({
  text,
  extractedDoc = null,
  sourceName = 'Uploaded Document',
  model,
  numQuestions = 6,
  questionTypes = ['multiple_choice', 'true_false', 'identification'],
  difficulty = 'intermediate',
  onProgress = null
}) {
  const emit = (stage, percent, message) => {
    if (typeof onProgress === 'function') onProgress({ stage, percent, message });
  };

  const selectedModel = await resolveModelName(model);
  const doc = extractedDoc?.chunks?.length ? extractedDoc : buildStructuredDocFromRawText(text || '');
  const count = Math.min(30, Math.max(1, parseInt(numQuestions, 10) || 6));
  const allowedTypes = (Array.isArray(questionTypes) && questionTypes.length > 0)
    ? questionTypes.filter((t) => ['multiple_choice', 'true_false', 'identification'].includes(t))
    : ['multiple_choice', 'true_false', 'identification'];

  emit('planning', 15, `Partitioning ${doc.chunks.length} chunks into targeted quiz batches...`);

  const batches = buildQuizChunkBatches(doc.chunks, { numQuestions: count, questionTypes: allowedTypes });

  const batchSchema = {
    type: 'object',
    properties: {
      quiz_title: { type: 'string', description: 'Short quiz title based on the source topic' },
      questions: {
        type: 'array',
        description: 'Distinct grounded quiz questions derived strictly from the provided source chunks',
        items: {
          type: 'object',
          properties: {
            question_type: { type: 'string', enum: allowedTypes },
            question_text: { type: 'string', description: 'Clear standalone question grounded in the source' },
            points: { type: 'integer' },
            choices: {
              type: 'array',
              description: '4 distinct choices for multiple_choice, 2 (True/False) for true_false, or [] for identification',
              items: {
                type: 'object',
                properties: {
                  text: { type: 'string' },
                  isCorrect: { type: 'boolean' }
                },
                required: ['text', 'isCorrect']
              }
            },
            correct_answer: { type: 'string', description: 'Exact correct answer phrase from the source text' },
            explanation: { type: 'string', description: '1 sentence explaining why this answer is right based on the text' },
            source_page: { type: 'integer', description: 'Integer page number from the [p. X] tag' }
          },
          required: ['question_type', 'question_text', 'choices', 'correct_answer', 'explanation', 'source_page']
        }
      }
    },
    required: ['questions']
  };

  const collectedRaw = [];
  const seenChunkIds = new Set();
  const askedSummaries = [];
  let suggestedTitle = '';
  const batchMetrics = [];

  for (let bIdx = 0; bIdx < batches.length; bIdx++) {
    const batch = batches[bIdx];
    const batchContext = formatChunksForPrompt(batch.chunks);
    const sharesChunksWithEarlierBatch = batch.chunks.some((c) => seenChunkIds.has(c.id));
    batch.chunks.forEach((c) => seenChunkIds.add(c.id));

    // Explicitly assign each question in this batch to a distinct chunk/page to eliminate duplicates!
    const assignmentLines = batch.targetTypes.map((t, i) => {
      const assignedChunk = batch.chunks[i % batch.chunks.length];
      return `- Q${i + 1}: question_type="${t}" -> ONLY use [p. ${assignedChunk.pageStart} | ${assignedChunk.heading}]`;
    });
    const pctBase = 18 + Math.round((bIdx / batches.length) * 62);

    emit('generating_quiz', pctBase, `Generating batch ${bIdx + 1}/${batches.length} (${batch.targetTypes.length} targeted questions)...`);

    const sysPrompt = [
      'You are an academic exam author creating factual quiz questions strictly from the provided source excerpts.',
      `Output a JSON object with a "questions" array containing EXACTLY ${batch.targetTypes.length} distinct questions matching the required plan. Difficulty: ${difficulty}.`,
      'RULES:',
      '- multiple_choice: include 4 distinct options in "choices" (ONLY ONE isCorrect=true); copy the exact correct term/phrase verbatim from the excerpt into "correct_answer" and that choice.',
      '- true_false: include 2 options [{"text":"True","isCorrect":...},{"text":"False","isCorrect":...}] and set "correct_answer" to "True" or "False".',
      '- identification: set "choices" to [] and put a verbatim 1-3 word term from the excerpt in "correct_answer".',
      '- Every question MUST cite the exact integer "source_page" from [p. X] and include a 1-sentence factual "explanation" grounded ONLY in the excerpt.'
    ].join('\n');

    const userPrompt = [
      `Source: ${sourceName}`,
      batch.focusAngle ? `Question Focus Angle: ${batch.focusAngle}` : '',
      `REQUIRED PLAN (return EXACTLY ${batch.targetTypes.length} items in "questions"):`,
      ...assignmentLines,
      // Only include concise topic exclusions when reusing a chunk (avoids 1.5B pink-elephant contamination!)
      sharesChunksWithEarlierBatch && askedSummaries.length > 0
        ? `\nAlready tested answers (pick DIFFERENT concepts/facts):\n- ${askedSummaries.slice(-5).join('\n- ')}`
        : '',
      '',
      'SOURCE EXCERPTS:',
      batchContext,
      '',
      `Return JSON with all ${batch.targetTypes.length} questions now.`
    ].filter(Boolean).join('\n');

    const { parsed, metrics } = await streamJsonCall({
      model: selectedModel,
      schema: batchSchema,
      systemPrompt: sysPrompt,
      userPrompt,
      temperature: sharesChunksWithEarlierBatch ? 0.22 : 0.16,
      numPredict: Math.min(1800, Math.max(950, batch.targetTypes.length * 420)),
      maxCtxCap: 2560
    });

    batchMetrics.push(metrics);
    if (!suggestedTitle && parsed?.quiz_title) {
      suggestedTitle = String(parsed.quiz_title).trim();
    }

    const items = Array.isArray(parsed?.questions) ? parsed.questions : [];
    items.slice(0, batch.targetTypes.length).forEach((q, qIdx) => {
      const norm = normalizeQuizQuestion(q, batch.targetTypes[qIdx] || allowedTypes[0], allowedTypes);
      if (norm.question_text) {
        collectedRaw.push(norm);
        askedSummaries.push(`${norm.correct_answer || norm.question_text.slice(0, 48)}`);
      }
    });
  }

  emit('validating', 82, 'Verifying answers against source pages and removing duplicates...');

  // Programmatic verification, exact page grounding & deduplication
  let { questions: verifiedQuestions, stats } = verifyAndDeduplicateQuizQuestions(collectedRaw, doc.chunks, doc.text);

  // Bounded convergence loop: if deduplication or short batches left us below `count`, generate
  // small 2-3 question top-up batches until reaching exact requested `count`!
  const topUpAngles = [
    'Test a specific term, definition, or concept NOT yet asked',
    'Test a cause-effect, comparison, or rule from a different sentence in the excerpt',
    'Create a True/False or scenario check on a detail not yet covered',
    'Focus on practical workflow steps, roles, or criteria mentioned in the text'
  ];
  const maxTopUpPasses = Math.min(10, Math.ceil(count / 2) + 2);
  let topUpPass = 0;
  let stalePasses = 0;

  while (verifiedQuestions.length < count && doc.chunks.length > 0 && topUpPass < maxTopUpPasses && stalePasses < 2) {
    const missing = count - verifiedQuestions.length;
    const askNow = Math.min(3, missing);

    // Count how many verified questions already come from each page so we target least-covered chunks first
    const pageCounts = new Map();
    verifiedQuestions.forEach((q) => {
      const p = Number(q.source_page) || 1;
      pageCounts.set(p, (pageCounts.get(p) || 0) + 1);
    });
    const sortedChunks = [...doc.chunks].sort((a, b) => {
      const diff = (pageCounts.get(a.pageStart) || 0) - (pageCounts.get(b.pageStart) || 0);
      return diff !== 0 ? diff : ((a.index + topUpPass) % doc.chunks.length) - ((b.index + topUpPass) % doc.chunks.length);
    });

    const targetChunks = sortedChunks.slice(0, Math.min(2, sortedChunks.length));
    const missingTypes = Array.from({ length: askNow }, (_, i) => allowedTypes[(verifiedQuestions.length + i + topUpPass) % allowedTypes.length]);
    const angle = topUpAngles[topUpPass % topUpAngles.length];

    const topUpPlan = missingTypes.map((t, i) => {
      const c = targetChunks[i % targetChunks.length];
      return `- Q${i + 1}: question_type="${t}" -> ONLY use [p. ${c.pageStart} | ${c.heading}]`;
    });

    const pctTopUp = Math.min(96, 84 + Math.round(((topUpPass + 1) / maxTopUpPasses) * 12));
    emit('validating', pctTopUp, `Top-up pass ${topUpPass + 1}: generating ${askNow} more question(s) (${verifiedQuestions.length}/${count} ready)...`);

    const prevLen = verifiedQuestions.length;
    try {
      const existingAnswers = verifiedQuestions
        .map((q) => q.correct_answer)
        .filter((a) => a && !/^(true|false)$/i.test(a))
        .slice(-8);

      const topUp = await streamJsonCall({
        model: selectedModel,
        schema: batchSchema,
        systemPrompt: [
          `Generate EXACTLY ${askNow} NEW, DISTINCT quiz question(s) strictly from the provided excerpt.`,
          `Focus: ${angle}.`,
          'Include 4 distinct choices for multiple_choice, 2 (True/False) for true_false, [] for identification, exact verbatim correct_answer, 1-sentence explanation, and integer source_page.',
          'Output compact valid JSON only.'
        ].join('\n'),
        userPrompt: [
          `REQUIRED PLAN (EXACTLY ${askNow} items):`,
          ...topUpPlan,
          existingAnswers.length > 0 ? `\nAlready tested answers (choose DIFFERENT facts/terms): ${existingAnswers.join(', ')}` : '',
          '',
          'SOURCE EXCERPT:',
          formatChunksForPrompt(targetChunks)
        ].filter(Boolean).join('\n'),
        temperature: Math.min(0.32, 0.20 + topUpPass * 0.03),
        numPredict: Math.min(1600, Math.max(850, askNow * 420)),
        maxCtxCap: 2240
      });
      batchMetrics.push(topUp.metrics);
      const extraItems = (topUp.parsed?.questions || []).map((q, idx) =>
        normalizeQuizQuestion(q, missingTypes[idx] || allowedTypes[0], allowedTypes)
      );
      const merged = verifyAndDeduplicateQuizQuestions([...verifiedQuestions, ...extraItems], doc.chunks, doc.text, {
        dropUngrounded: topUpPass < maxTopUpPasses - 2
      });
      verifiedQuestions = merged.questions;
      stats = {
        ...merged.stats,
        duplicatesRemoved: stats.duplicatesRemoved + merged.stats.duplicatesRemoved
      };
    } catch {
      // Keep already verified questions cleanly and allow next pass
    }

    if (verifiedQuestions.length === prevLen) {
      stalePasses++;
    } else {
      stalePasses = 0;
    }
    topUpPass++;
  }

  const finalQuestions = verifiedQuestions.slice(0, count);

  return {
    model: selectedModel,
    quiz_title: suggestedTitle || `Quiz: ${sourceName.replace(/\.[^.]+$/, '')}`,
    instructions: `Answer all ${finalQuestions.length} questions based on "${sourceName}" within the allotted time.`,
    questions: finalQuestions,
    validation: {
      ...stats,
      requestedCount: count,
      batchesRun: batches.length,
      totalChunks: doc.chunks.length
    },
    telemetry: {
      batches: batchMetrics,
      avgTokensPerSec: batchMetrics.filter((m) => m.tokensPerSec).length > 0
        ? Math.round((batchMetrics.reduce((s, m) => s + (m.tokensPerSec || 0), 0) / batchMetrics.filter((m) => m.tokensPerSec).length) * 10) / 10
        : null
    }
  };
}
