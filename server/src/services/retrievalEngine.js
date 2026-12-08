import { estimateTokens } from './pdfExtractor.js';

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'by', 'can', 'could', 'did', 'do', 'does',
  'for', 'from', 'had', 'has', 'have', 'he', 'her', 'his', 'how', 'if', 'in', 'into', 'is', 'it', 'its',
  'may', 'more', 'most', 'not', 'of', 'on', 'one', 'or', 'our', 'out', 'over', 'she', 'should', 'so',
  'some', 'such', 'than', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they', 'this',
  'those', 'through', 'to', 'too', 'two', 'under', 'up', 'use', 'used', 'using', 'very', 'was', 'we',
  'were', 'what', 'when', 'where', 'which', 'while', 'who', 'why', 'will', 'with', 'would', 'you', 'your',
  'about', 'after', 'all', 'also', 'any', 'because', 'before', 'between', 'both', 'but', 'each', 'only',
  'other', 'same', 'true', 'false', 'following', 'correct', 'answer', 'question', 'statement', 'based', 'text'
]);

/**
 * Lightweight deterministic stemmer + tokenizer for fast local BM25 & TF-IDF matching (zero external deps).
 */
export function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/^-+|-+$/g, ''))
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t))
    .map((t) => {
      if (t.length > 5 && t.endsWith('ing')) return t.slice(0, -3);
      if (t.length > 4 && t.endsWith('ies')) return `${t.slice(0, -3)}y`;
      if (t.length > 4 && t.endsWith('ed')) return t.slice(0, -2);
      if (t.length > 4 && t.endsWith('es')) return t.slice(0, -2);
      if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
      return t;
    });
}

function charTrigrams(text) {
  const clean = String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const map = new Map();
  for (let i = 0; i <= clean.length - 3; i++) {
    const g = clean.slice(i, i + 3);
    if (g.trim().length < 2) continue;
    map.set(g, (map.get(g) || 0) + 1);
  }
  return map;
}

function cosineMap(a, b) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [, v] of a) normA += v * v;
  for (const [, v] of b) normB += v * v;
  if (normA === 0 || normB === 0) return 0;
  for (const [k, v] of a) {
    const bv = b.get(k);
    if (bv) dot += v * bv;
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function cosineArray(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/**
 * Reciprocal Rank Fusion (RRF, k = 60) combining multiple ranked candidate lists.
 */
export function reciprocalRankFusion(rankedLists, { k = 60, weights = null } = {}) {
  const fused = new Map();
  rankedLists.forEach((list, listIdx) => {
    const w = Array.isArray(weights) ? (weights[listIdx] ?? 1.0) : 1.0;
    list.forEach((item, rank) => {
      const prev = fused.get(item.id) || 0;
      fused.set(item.id, prev + w * (1.0 / (k + rank + 1)));
    });
  });
  return [...fused.entries()]
    .map(([id, score]) => ({ id, score }))
    .sort((a, b) => b.score - a.score);
}

/**
 * Local Hybrid Document Index (BM25 + Subword TF-IDF Cosine + Optional Local Ollama Embeddings fused via RRF).
 */
export class LocalHybridIndex {
  constructor(chunks = []) {
    this.chunks = chunks;
    this.docCount = chunks.length;
    this.df = new Map();
    this.chunkMeta = [];
    this.embeddings = new Map(); // optional dense vectors if local embedding model is available

    let totalLen = 0;
    for (const chunk of chunks) {
      const headingTokens = tokenize(chunk.heading || '');
      const bodyTokens = tokenize(chunk.text || '');
      // 2x weight on heading terms for better structural recall
      const allTokens = [...headingTokens, ...headingTokens, ...bodyTokens];
      const tf = new Map();
      for (const tok of allTokens) {
        tf.set(tok, (tf.get(tok) || 0) + 1);
      }
      for (const tok of tf.keys()) {
        this.df.set(tok, (this.df.get(tok) || 0) + 1);
      }
      totalLen += allTokens.length;
      this.chunkMeta.push({
        id: chunk.id,
        chunk,
        tf,
        len: allTokens.length,
        trigrams: charTrigrams(`${chunk.heading || ''} ${chunk.text || ''}`)
      });
    }
    this.avgDocLen = this.docCount > 0 ? totalLen / this.docCount : 1;
  }

  setEmbeddings(chunkIdToVector) {
    if (!chunkIdToVector) return;
    for (const [id, vec] of Object.entries(chunkIdToVector)) {
      if (Array.isArray(vec) && vec.length > 0) this.embeddings.set(id, vec);
    }
  }

  search(query, { topK = 5, queryEmbedding = null } = {}) {
    if (this.docCount === 0) return [];
    const qTokens = tokenize(query);
    const qTrigrams = charTrigrams(query);
    const k1 = 1.5;
    const b = 0.75;

    // 1. Sparse BM25 ranking
    const bm25Ranked = this.chunkMeta
      .map((meta) => {
        let score = 0;
        for (const tok of qTokens) {
          const freq = meta.tf.get(tok) || 0;
          if (freq === 0) continue;
          const docFreq = this.df.get(tok) || 0;
          const idf = Math.log(1 + (this.docCount - docFreq + 0.5) / (docFreq + 0.5));
          score += idf * ((freq * (k1 + 1)) / (freq + k1 * (1 - b + b * (meta.len / this.avgDocLen))));
        }
        return { id: meta.id, score };
      })
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score);

    // 2. Character trigram / lexical cosine ranking (robust against OCR typos and hyphen variants)
    const trigramRanked = this.chunkMeta
      .map((meta) => ({ id: meta.id, score: cosineMap(qTrigrams, meta.trigrams) }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score);

    const lists = [bm25Ranked, trigramRanked];
    const weights = [0.65, 0.35];

    // 3. Optional dense embedding vector ranking if local embedding model ran
    if (queryEmbedding && this.embeddings.size > 0) {
      const denseRanked = this.chunkMeta
        .map((meta) => ({
          id: meta.id,
          score: cosineArray(queryEmbedding, this.embeddings.get(meta.id))
        }))
        .filter((r) => r.score > 0)
        .sort((a, b) => b.score - a.score);
      if (denseRanked.length > 0) {
        lists.push(denseRanked);
        weights[0] = 0.4;
        weights[1] = 0.2;
        weights.push(0.4);
      }
    }

    const fused = reciprocalRankFusion(lists, { k: 60, weights });
    const byId = new Map(this.chunks.map((c) => [c.id, c]));

    return fused.slice(0, topK).map((f) => ({
      chunk: byId.get(f.id),
      score: Math.round(f.score * 10000) / 10000
    })).filter((r) => Boolean(r.chunk));
  }
}

/**
 * Formats chunks compactly with explicit `[p. X]` markers and headings for small local models.
 */
export function formatChunksForPrompt(chunks) {
  return chunks.map((c) => {
    const pageTag = c.pageStart === c.pageEnd ? `p. ${c.pageStart}` : `pp. ${c.pageStart}-${c.pageEnd}`;
    return `[${pageTag} | ${c.heading}]\n${c.text}`;
  }).join('\n\n---\n\n');
}

/**
 * Selects maximum-coverage chunks across ALL sections/pages within a strict token budget for 1.5B lesson synthesis.
 * Prevents "lost in the middle" by sampling evenly across headings/pages and boosting chunks matching custom guidance.
 */
export function selectContextForLesson(chunks, { maxTokens = 1450, customInstructions = '' } = {}) {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    return { selectedChunks: [], formattedContext: '', totalEstTokens: 0, coveragePages: [] };
  }

  const totalTokensAll = chunks.reduce((sum, c) => sum + (c.estTokens || estimateTokens(c.text)), 0);
  if (totalTokensAll <= maxTokens) {
    const pages = [...new Set(chunks.flatMap((c) => c.pages || [c.pageStart]))].sort((a, b) => a - b);
    return {
      selectedChunks: chunks,
      formattedContext: formatChunksForPrompt(chunks),
      totalEstTokens: totalTokensAll,
      coveragePages: pages
    };
  }

  // Score chunks by information density + table presence + optional teacher guidance match via Hybrid Index
  const index = new LocalHybridIndex(chunks);
  const guidanceScores = new Map();
  if (customInstructions && customInstructions.trim().length >= 4) {
    const hits = index.search(customInstructions, { topK: chunks.length });
    hits.forEach((h) => guidanceScores.set(h.chunk.id, h.score));
  }

  // Group chunks by primary section / page so EVERY major topic across the whole document gets represented
  const sectionGroups = new Map();
  chunks.forEach((c) => {
    const key = `${c.pageStart}:${(c.sectionPath || c.heading || '').split('>')[0].trim()}`;
    if (!sectionGroups.has(key)) sectionGroups.set(key, []);
    sectionGroups.get(key).push(c);
  });

  const picked = [];
  const pickedIds = new Set();
  let usedTokens = 0;

  // Round 1: pick the highest-value representative chunk from each section group (uniform cross-document coverage!)
  const groupKeys = [...sectionGroups.keys()];
  for (const key of groupKeys) {
    const group = sectionGroups.get(key);
    const best = [...group].sort((a, b) => {
      const scoreA = (guidanceScores.get(a.id) || 0) * 50 + (a.hasTable ? 15 : 0) + Math.min(20, a.charCount / 60);
      const scoreB = (guidanceScores.get(b.id) || 0) * 50 + (b.hasTable ? 15 : 0) + Math.min(20, b.charCount / 60);
      return scoreB - scoreA;
    })[0];

    const tok = best.estTokens || estimateTokens(best.text);
    if (usedTokens + tok <= maxTokens) {
      picked.push(best);
      pickedIds.add(best.id);
      usedTokens += tok;
    } else if (picked.length < 3 || maxTokens - usedTokens >= 140) {
      // Compress remaining chunk cleanly to fit budget instead of dropping a whole chapter
      const remainingChars = Math.max(320, Math.floor((maxTokens - usedTokens) * 3.5));
      const trimmed = best.text.slice(0, remainingChars).replace(/\s+\S*$/, '') + '...';
      picked.push({ ...best, text: trimmed, charCount: trimmed.length, estTokens: estimateTokens(trimmed) });
      pickedIds.add(best.id);
      usedTokens += estimateTokens(trimmed);
    }
  }

  // Round 2: fill remaining token headroom with highest-density unpicked chunks
  const remaining = chunks
    .filter((c) => !pickedIds.has(c.id))
    .sort((a, b) => ((guidanceScores.get(b.id) || 0) * 50 + (b.hasTable ? 10 : 0)) - ((guidanceScores.get(a.id) || 0) * 50 + (a.hasTable ? 10 : 0)));

  for (const c of remaining) {
    const tok = c.estTokens || estimateTokens(c.text);
    if (usedTokens + tok <= maxTokens) {
      picked.push(c);
      pickedIds.add(c.id);
      usedTokens += tok;
    }
  }

  // Restore original document reading order (chronological/logical coherence)
  picked.sort((a, b) => a.index - b.index);
  const pages = [...new Set(picked.flatMap((c) => c.pages || [c.pageStart]))].sort((a, b) => a - b);

  return {
    selectedChunks: picked,
    formattedContext: formatChunksForPrompt(picked),
    totalEstTokens: usedTokens,
    coveragePages: pages
  };
}

/**
 * Partitions document chunks into focused non-overlapping sequential batches for 1.5B quiz generation.
 * Each batch gets a small prompt (~450-850 tokens), specific question types, and unique source pages so
 * 1.5B models avoid duplicate questions and achieve higher factual grounding!
 */
export function buildQuizChunkBatches(chunks, { numQuestions = 6, questionTypes = ['multiple_choice', 'true_false', 'identification'] } = {}) {
  const safeChunks = Array.isArray(chunks) && chunks.length > 0 ? chunks : [];
  const totalQ = Math.min(30, Math.max(1, parseInt(numQuestions, 10) || 6));
  const types = Array.isArray(questionTypes) && questionTypes.length > 0
    ? questionTypes
    : ['multiple_choice', 'true_false', 'identification'];

  // Assign exact question type plan across all requested questions (balanced rotation)
  const typePlan = [];
  for (let i = 0; i < totalQ; i++) {
    typePlan.push(types[i % types.length]);
  }

  // Keep every Ollama 1.5B call compact (2-3 questions MAX) regardless of chunk count so requesting
  // 10, 15, or 20+ items never overloads a single call and never stalls at ~6 questions!
  const maxPerBatch = totalQ >= 8 ? 2 : 3;
  const batchCount = Math.max(1, Math.ceil(totalQ / maxPerBatch));

  const focusAngles = [
    'Core definitions, key terms, and foundational concepts',
    'Specific processes, mechanisms, steps, or rules described in the text',
    'Practical examples, use cases, and real-world applications mentioned',
    'Contrasts, distinctions, advantages, or limitations stated in the source',
    'Specific details, parameters, criteria, or outcomes referenced in the text',
    'Conceptual relationships, causes, and effects explicitly explained'
  ];

  // If there are fewer chunks than batches, try subdividing longer chunks into distinct sub-passages
  // so different batches naturally read different paragraphs/sentences of the same module!
  let workingChunks = safeChunks;
  if (safeChunks.length > 0 && safeChunks.length < batchCount) {
    const expanded = [];
    for (const chunk of safeChunks) {
      const paragraphs = String(chunk.text || '')
        .split(/\n{2,}|(?<=[.!?])\s+(?=[A-Z0-9])/)
        .map((p) => p.trim())
        .filter((p) => p.length >= 45);
      if (paragraphs.length >= 4) {
        const mid = Math.ceil(paragraphs.length / 2);
        const firstHalf = paragraphs.slice(0, mid).join(' ');
        const secondHalf = paragraphs.slice(mid).join(' ');
        expanded.push({ ...chunk, id: `${chunk.id}-a`, text: firstHalf, charCount: firstHalf.length, estTokens: estimateTokens(firstHalf) });
        expanded.push({ ...chunk, id: `${chunk.id}-b`, text: secondHalf, charCount: secondHalf.length, estTokens: estimateTokens(secondHalf) });
      } else {
        expanded.push(chunk);
      }
    }
    if (expanded.length > safeChunks.length) {
      workingChunks = expanded;
    }
  }

  const batches = [];
  for (let b = 0; b < batchCount; b++) {
    batches.push({
      batchIndex: b,
      chunks: [],
      targetTypes: [],
      focusAngle: focusAngles[b % focusAngles.length]
    });
  }

  // Distribute chunks evenly in document order across batches
  if (workingChunks.length <= batchCount) {
    for (let b = 0; b < batchCount; b++) {
      const c = workingChunks[b % workingChunks.length];
      if (c) batches[b].chunks.push(c);
    }
  } else {
    // Spread chunks across batches; cap each batch to at most 3 representative chunks (~700-950 tokens)
    const perBatch = Math.ceil(workingChunks.length / batchCount);
    for (let b = 0; b < batchCount; b++) {
      const slice = workingChunks.slice(b * perBatch, (b + 1) * perBatch);
      if (slice.length === 0) {
        batches[b].chunks = [workingChunks[b % workingChunks.length]];
      } else if (slice.length <= 3) {
        batches[b].chunks = slice;
      } else {
        // Pick start, middle, end of this batch slice
        batches[b].chunks = [slice[0], slice[Math.floor(slice.length / 2)], slice[slice.length - 1]];
      }
    }
  }

  // Distribute question type targets sequentially so each batch gets <= maxPerBatch items
  typePlan.forEach((qt, idx) => {
    const bIdx = Math.min(batchCount - 1, Math.floor(idx / maxPerBatch));
    batches[bIdx].targetTypes.push(qt);
  });

  return batches.filter((b) => b.targetTypes.length > 0 && b.chunks.length > 0);
}

/**
 * Finds the best supporting sentence snippet from a chunk for a given claim/answer.
 */
function findBestSupportingExcerpt(chunkText, queryText) {
  const sentences = String(chunkText || '')
    .replace(/\|/g, ' ')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 18 && !/^#{1,4}\s/.test(s) && !/^[-|\s]+$/.test(s));

  if (sentences.length === 0) return String(chunkText || '').slice(0, 140).trim();

  const qToks = new Set(tokenize(queryText));
  let best = sentences[0];
  let bestOverlap = -1;

  for (const s of sentences) {
    const sToks = tokenize(s);
    const overlap = sToks.filter((t) => qToks.has(t)).length;
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = s;
    }
  }
  return best.slice(0, 180).trim();
}

/**
 * Computes lexical grounding score (0..100) of generated text against source text.
 */
export function computeSourceGroundingScore(generatedText, sourceText) {
  const genTokens = tokenize(generatedText);
  if (genTokens.length === 0) return 0;
  const srcSet = new Set(tokenize(sourceText));
  const srcLower = String(sourceText || '').toLowerCase();

  let matched = 0;
  for (const tok of genTokens) {
    if (srcSet.has(tok) || (tok.length >= 3 && srcLower.includes(tok))) {
      matched++;
    }
  }
  return Math.round((matched / genTokens.length) * 1000) / 10;
}

function stemTokenOverlap(textA, textB) {
  const a = new Set(tokenize(textA));
  const b = new Set(tokenize(textB));
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

function rawWordOverlap(textA, textB) {
  const toSet = (s) => new Set(String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter((w) => w.length > 3));
  const a = toSet(textA);
  const b = toSet(textB);
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/**
 * Verifies, grounds, cites exact source pages, rejects ungrounded answers, and strictly deduplicates generated quiz questions.
 */
export function verifyAndDeduplicateQuizQuestions(questions, chunks, fullSourceText, { dropUngrounded = true } = {}) {
  const index = new LocalHybridIndex(chunks);
  const fullLower = String(fullSourceText || '').toLowerCase();
  const validPages = new Set(chunks.flatMap((c) => c.pages || [c.pageStart]));

  const verified = [];
  let duplicatesRemoved = 0;
  let ungroundedFlagged = 0;

  for (const q of questions) {
    if (!q?.question_text || String(q.question_text).trim().length < 8) continue;

    // 1. Duplicate check (balanced thresholds so distinct questions on the same module/topic are preserved!)
    const isDuplicate = verified.some((existing) => {
      const stemSim = stemTokenOverlap(existing.question_text, q.question_text);
      const rawSim = rawWordOverlap(existing.question_text, q.question_text);
      if (stemSim >= 0.58 || rawSim >= 0.62) return true;
      const ansA = String(existing.correct_answer || '').trim().toLowerCase();
      const ansB = String(q.correct_answer || '').trim().toLowerCase();
      if (
        ansA.length >= 3 &&
        ansA === ansB &&
        existing.question_type !== 'true_false' &&
        (stemSim >= 0.34 || rawSim >= 0.36)
      ) {
        return true;
      }
      return false;
    });

    if (isDuplicate) {
      duplicatesRemoved++;
      continue;
    }

    // 2. Match question + correct answer to best source chunk for verified page citation & excerpt
    const queryStr = `${q.question_text} ${q.correct_answer || ''} ${q.explanation || ''}`;
    const hits = index.search(queryStr, { topK: 2 });
    const bestChunk = hits[0]?.chunk || chunks[0] || null;

    let resolvedPage = Number(q.source_page) || null;
    if (!resolvedPage || !validPages.has(resolvedPage)) {
      resolvedPage = bestChunk?.pageStart || 1;
    } else if (bestChunk && bestChunk.pageStart !== resolvedPage) {
      const guessedChunk = chunks.find((c) => (c.pages || [c.pageStart]).includes(resolvedPage));
      const guessedScore = guessedChunk ? computeSourceGroundingScore(queryStr, guessedChunk.text) : 0;
      const bestScore = computeSourceGroundingScore(queryStr, bestChunk.text);
      if (bestScore > guessedScore + 12) {
        resolvedPage = bestChunk.pageStart;
      }
    }

    const citationChunk = chunks.find((c) => (c.pages || [c.pageStart]).includes(resolvedPage)) || bestChunk;
    const excerpt = citationChunk ? findBestSupportingExcerpt(citationChunk.text, queryStr) : '';

    // 3. Strict answer grounding verification against source text
    const answerText = String(q.correct_answer || '').trim();
    let answerVerified = false;
    if (q.question_type === 'true_false') {
      answerVerified = computeSourceGroundingScore(q.question_text, citationChunk?.text || fullSourceText) >= 50;
    } else {
      const exactHit = answerText.length >= 2 && fullLower.includes(answerText.toLowerCase());
      const tokenScore = computeSourceGroundingScore(answerText, citationChunk?.text || fullSourceText);
      answerVerified = exactHit || tokenScore >= 60;
    }

    const overallGrounding = computeSourceGroundingScore(
      `${q.question_text} ${answerText} ${q.explanation || ''}`,
      citationChunk?.text || fullSourceText
    );

    if (!answerVerified) {
      ungroundedFlagged++;
      if (dropUngrounded && overallGrounding < 40) {
        continue;
      }
    }

    // 4. Ensure explanation includes transparent source page reference
    let cleanExplanation = String(q.explanation || excerpt || 'Derived directly from the uploaded material.').trim();
    if (!/(?:page\s*\d+|p\.\s*\d+)/i.test(cleanExplanation)) {
      cleanExplanation = `${cleanExplanation.replace(/\.$/, '')}. (Source: Page ${resolvedPage})`;
    }

    verified.push({
      ...q,
      explanation: cleanExplanation,
      source_page: resolvedPage,
      source_section: citationChunk?.heading || '',
      source_excerpt: excerpt,
      answer_verified: answerVerified,
      grounding_score: overallGrounding
    });
  }

  return {
    questions: verified,
    stats: {
      verifiedCount: verified.length,
      duplicatesRemoved,
      ungroundedFlagged,
      avgGroundingScore: verified.length > 0
        ? Math.round((verified.reduce((acc, q) => acc + q.grounding_score, 0) / verified.length) * 10) / 10
        : 0
    }
  };
}

/**
 * Verifies lesson sections against indexed chunks and ensures every section carries accurate `source_pages`.
 */
export function verifyLessonSectionsGrounding(sections, chunks, fullSourceText) {
  const index = new LocalHybridIndex(chunks);
  const validPages = new Set(chunks.flatMap((c) => c.pages || [c.pageStart]));

  const verifiedSections = sections.map((sec) => {
    const query = `${sec.heading || ''} ${sec.explanation || ''} ${(sec.key_points || []).join(' ')}`;
    const hits = index.search(query, { topK: 2 });

    let pages = Array.isArray(sec.source_pages)
      ? sec.source_pages.map((n) => parseInt(n, 10)).filter((n) => Number.isFinite(n) && validPages.has(n))
      : [];

    if (pages.length === 0 && hits.length > 0) {
      pages = [...new Set(hits.map((h) => h.chunk.pageStart))].sort((a, b) => a - b);
    }
    if (pages.length === 0) pages = [1];

    const supportingText = hits.map((h) => h.chunk.text).join('\n') || fullSourceText;
    const groundingScore = computeSourceGroundingScore(query, supportingText);

    return {
      ...sec,
      source_pages: pages,
      grounding_score: groundingScore
    };
  });

  const avgGroundingScore = verifiedSections.length > 0
    ? Math.round((verifiedSections.reduce((acc, s) => acc + s.grounding_score, 0) / verifiedSections.length) * 10) / 10
    : 0;

  return { sections: verifiedSections, avgGroundingScore };
}
