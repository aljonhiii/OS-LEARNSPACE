import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { execFile, execFileSync } from 'child_process';
import { promisify } from 'util';
import { PDFParse } from 'pdf-parse';

const execFileAsync = promisify(execFile);

const MAX_OCR_PAGES = Math.max(1, parseInt(process.env.PDF_MAX_OCR_PAGES || '15', 10));
const MIN_PAGE_TEXT_CHARS = 40;
const COMPOUND_HYPHEN_PREFIXES = new Set([
  'context', 'multi', 'self', 'non', 'pre', 'post', 'sub', 'cross', 'real',
  'write', 'read', 'double', 'single', 'kernel', 'user', 'time', 'high', 'low',
  'long', 'short', 'fixed', 'round', 'first', 'best', 'worst', 'full', 'half',
  'top', 'bottom', 'in', 'on', 'off', 'out', 'two', 'three', 'four', 'end', 'back', 'front', 'open', 'closed'
]);

let cachedTools = null;

/**
 * Checks once whether local poppler-utils (pdftotext, pdftoppm) and tesseract-ocr binaries exist.
 */
export function detectLocalPdfTools() {
  if (cachedTools) return cachedTools;
  const hasBin = (bin) => {
    try {
      execFileSync('which', [bin], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  };
  cachedTools = {
    pdftotext: hasBin('pdftotext'),
    pdftoppm: hasBin('pdftoppm'),
    tesseract: hasBin('tesseract')
  };
  return cachedTools;
}

export function countWords(text) {
  if (!text) return 0;
  return String(text).split(/\s+/).filter(Boolean).length;
}

export function estimateTokens(text) {
  if (!text) return 0;
  return Math.ceil(String(text).length / 3.8);
}

export function normalizeExtractedText(raw) {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Repairs hyphenated line breaks (`context-\nswitching` -> `context-switching`, `algo-\nrithm` -> `algorithm`).
 */
function repairHyphenatedWraps(text) {
  return String(text || '').replace(/([A-Za-z]{2,})-\n([a-z]{2,})/g, (_m, left, right) => {
    if (COMPOUND_HYPHEN_PREFIXES.has(left.toLowerCase())) {
      return `${left}-${right}`;
    }
    return `${left}${right}`;
  });
}

function normalizeForHeaderMatch(line) {
  return String(line || '')
    .trim()
    .toLowerCase()
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ');
}

function isStandalonePageNumber(line) {
  const s = String(line || '').trim();
  return /^(?:page\s*\d+(?:\s*(?:of|\/)\s*\d+)?|\d+\s*(?:of|\/)\s*\d+|-\s*\d+\s*-|\d{1,4})$/i.test(s);
}

/**
 * Detects and removes repeated running headers and footers across multi-page PDFs.
 */
function stripRepeatedHeadersAndFooters(rawPages) {
  const totalPages = rawPages.length;
  let headersRemoved = 0;
  let footersRemoved = 0;

  if (totalPages < 2) {
    return {
      pages: rawPages.map((p) => {
        const lines = p.split('\n');
        const cleaned = lines.filter((line, idx) => {
          if ((idx === 0 || idx === lines.length - 1) && isStandalonePageNumber(line)) {
            footersRemoved++;
            return false;
          }
          return true;
        });
        return cleaned.join('\n');
      }),
      headersRemoved,
      footersRemoved
    };
  }

  const topFreq = new Map();
  const bottomFreq = new Map();

  const pageLines = rawPages.map((p) => {
    const lines = String(p || '').split('\n');
    const nonEmptyIndices = [];
    lines.forEach((l, idx) => {
      if (l.trim()) nonEmptyIndices.push(idx);
    });

    const topCandidates = nonEmptyIndices.slice(0, 2);
    const bottomCandidates = nonEmptyIndices.slice(-2);

    const seenTop = new Set();
    topCandidates.forEach((idx) => {
      const key = normalizeForHeaderMatch(lines[idx]);
      if (key.length >= 3 && key.length <= 120 && !seenTop.has(key)) {
        seenTop.add(key);
        topFreq.set(key, (topFreq.get(key) || 0) + 1);
      }
    });

    const seenBot = new Set();
    bottomCandidates.forEach((idx) => {
      const key = normalizeForHeaderMatch(lines[idx]);
      if (key.length >= 1 && key.length <= 120 && !seenBot.has(key)) {
        seenBot.add(key);
        bottomFreq.set(key, (bottomFreq.get(key) || 0) + 1);
      }
    });

    return { lines, nonEmptyIndices };
  });

  const threshold = Math.max(2, Math.ceil(totalPages * 0.5));
  const repeatedHeaders = new Set([...topFreq.entries()].filter(([, cnt]) => cnt >= threshold).map(([k]) => k));
  const repeatedFooters = new Set([...bottomFreq.entries()].filter(([, cnt]) => cnt >= threshold).map(([k]) => k));

  const cleanedPages = pageLines.map(({ lines, nonEmptyIndices }) => {
    const topSet = new Set(nonEmptyIndices.slice(0, 2));
    const botSet = new Set(nonEmptyIndices.slice(-2));
    const kept = [];

    lines.forEach((line, idx) => {
      const norm = normalizeForHeaderMatch(line);
      if (topSet.has(idx) && (repeatedHeaders.has(norm) || isStandalonePageNumber(line))) {
        headersRemoved++;
        return;
      }
      if (botSet.has(idx) && (repeatedFooters.has(norm) || isStandalonePageNumber(line))) {
        footersRemoved++;
        return;
      }
      kept.push(line);
    });

    return kept.join('\n');
  });

  return { pages: cleanedPages, headersRemoved, footersRemoved };
}

/**
 * Detects layout-aligned multi-column tables (from `pdftotext -layout`) and converts them to Markdown tables
 * so labels stay attached to their values rather than collapsing into prose.
 */
function reconstructTablesAndHeadings(pageText, pageNumber) {
  const rawLines = String(pageText || '').split('\n');
  const outLines = [];
  const headings = [];
  const tables = [];

  const splitCols = (line) => line.trim().split(/\s{3,}|\t+/).map((c) => c.trim()).filter(Boolean);

  let i = 0;
  while (i < rawLines.length) {
    const line = rawLines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      outLines.push('');
      i++;
      continue;
    }

    // Check for a contiguous multi-column table block (>= 2 rows with >= 3 columns, or >= 3 rows with >= 2 columns)
    const firstCols = splitCols(line);
    if (firstCols.length >= 2) {
      const block = [];
      let j = i;
      while (j < rawLines.length) {
        const cur = rawLines[j];
        if (!cur.trim()) break;
        const cols = splitCols(cur);
        if (cols.length >= 2 && Math.abs(cols.length - firstCols.length) <= 1) {
          block.push({ raw: cur, cols });
          j++;
        } else {
          break;
        }
      }

      const maxCols = Math.max(...block.map((r) => r.cols.length), 0);
      const isValidTable =
        (block.length >= 3 && maxCols >= 3) ||
        (block.length >= 4 && maxCols >= 2) ||
        (block.length >= 2 && maxCols >= 3 && i > 0 && /^table\s+\d+/i.test(rawLines[i - 1]?.trim() || ''));

      if (isValidTable) {
        const caption = i > 0 && /^table\s+\d+/i.test(rawLines[i - 1]?.trim() || '')
          ? rawLines[i - 1].trim()
          : `Table (Page ${pageNumber})`;

        const padRow = (cols) => {
          const copy = [...cols];
          while (copy.length < maxCols) copy.push('');
          return `| ${copy.slice(0, maxCols).map((c) => c.replace(/\|/g, '/')).join(' | ')} |`;
        };

        const headerRow = padRow(block[0].cols);
        const sepRow = `| ${Array(maxCols).fill('---').join(' | ')} |`;
        const dataRows = block.slice(1).map((r) => padRow(r.cols));
        const tableMd = [headerRow, sepRow, ...dataRows].join('\n');

        tables.push({
          page: pageNumber,
          caption,
          headers: block[0].cols,
          rowCount: block.length - 1,
          markdown: tableMd
        });

        outLines.push('');
        outLines.push(tableMd);
        outLines.push('');
        i = j;
        continue;
      }
    }

    // Detect headings / subtopics while preserving hierarchy
    const mdHeadingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    const numberedSubMatch = trimmed.match(/^(\d+\.\d+(?:\.\d+)?)\s+([A-Z].{2,95})$/);
    const numberedMainMatch = trimmed.match(/^(?:(?:chapter|module|unit|section|part)\s+\d+[:.\-\s]+|\d+\.\s+)([A-Z].{2,95})$/i);
    const isAllCapsHeading =
      trimmed.length >= 4 &&
      trimmed.length <= 75 &&
      /^[A-Z0-9][A-Z0-9\s:&,\-()/]+$/.test(trimmed) &&
      /[A-Z]{3,}/.test(trimmed) &&
      !/[.!?]$/.test(trimmed);

    if (mdHeadingMatch) {
      const level = mdHeadingMatch[1].length;
      const title = mdHeadingMatch[2].trim();
      headings.push({ level, title, page: pageNumber });
      outLines.push(`${'#'.repeat(Math.min(3, level + 1))} ${title}`);
    } else if (numberedSubMatch && !/[.;]$/.test(trimmed)) {
      headings.push({ level: 2, title: trimmed, page: pageNumber });
      outLines.push(`### ${trimmed}`);
    } else if (numberedMainMatch && !/[.;]$/.test(trimmed) && trimmed.length <= 95 && !/^\d+\)/.test(trimmed)) {
      headings.push({ level: 1, title: trimmed, page: pageNumber });
      outLines.push(`## ${trimmed}`);
    } else if (isAllCapsHeading) {
      headings.push({ level: 1, title: trimmed, page: pageNumber });
      outLines.push(`## ${trimmed}`);
    } else {
      outLines.push(trimmed.replace(/\s{2,}/g, ' '));
    }

    i++;
  }

  // Rejoin soft-wrapped prose lines inside paragraphs while keeping headings, bullets, and tables intact
  const merged = [];
  for (let k = 0; k < outLines.length; k++) {
    const cur = outLines[k];
    if (!cur) {
      merged.push('');
      continue;
    }
    const isBlockLine = /^#{1,4}\s|^\| |^[-*•]\s|^\d+[.)]\s|^Table\s+\d+/i.test(cur);
    const prev = merged[merged.length - 1];
    const prevIsBlock = !prev || /^#{1,4}\s|^\| |^Table\s+\d+/i.test(prev);

    if (!isBlockLine && !prevIsBlock && prev && !/[.!?:"']$/.test(prev)) {
      if (/[A-Za-z]{2,}-$/.test(prev) && /^[a-z]{2,}/.test(cur)) {
        const prefix = prev.match(/([A-Za-z]{2,})-$/)?.[1] || '';
        merged[merged.length - 1] = COMPOUND_HYPHEN_PREFIXES.has(prefix.toLowerCase())
          ? `${prev}${cur}`
          : `${prev.slice(0, -1)}${cur}`;
      } else {
        merged[merged.length - 1] = `${prev} ${cur}`;
      }
    } else {
      merged.push(cur);
    }
  }

  const finalPageText = normalizeExtractedText(repairHyphenatedWraps(merged.join('\n')));
  return { text: finalPageText, headings, tables };
}

/**
 * Runs local offline OCR (pdftoppm + tesseract) for a single scanned PDF page.
 */
async function ocrSinglePdfPage(filePath, pageNumber, tempDir) {
  const outPrefix = path.join(tempDir, `page-${pageNumber}`);
  await execFileAsync('pdftoppm', ['-png', '-r', '200', '-f', String(pageNumber), '-l', String(pageNumber), '-singlefile', filePath, outPrefix], {
    timeout: 30000
  });
  const imgPath = `${outPrefix}.png`;
  try {
    const { stdout } = await execFileAsync('tesseract', [imgPath, 'stdout', '--psm', '6', '-l', 'eng'], {
      timeout: 30000,
      maxBuffer: 8 * 1024 * 1024
    });
    return normalizeExtractedText(stdout || '');
  } finally {
    if (fs.existsSync(imgPath)) fs.unlinkSync(imgPath);
  }
}

/**
 * Extracts raw per-page text from PDF using layout-preserving `pdftotext -layout` (primary route)
 * with `pdf-parse` v2 fallback, then classifies and runs local OCR on any scanned/image-only pages.
 */
async function extractRawPdfPages(filePath) {
  const tools = detectLocalPdfTools();
  let rawPages = [];
  let route = 'pdf-parse';

  if (tools.pdftotext) {
    try {
      const { stdout } = await execFileAsync('pdftotext', ['-layout', '-enc', 'UTF-8', filePath, '-'], {
        timeout: 45000,
        maxBuffer: 32 * 1024 * 1024
      });
      // pdftotext separates pages with ASCII Form Feed (\f)
      const split = stdout.split('\f');
      // Remove trailing empty element after final form feed
      if (split.length > 1 && split[split.length - 1].trim() === '') {
        split.pop();
      }
      if (split.length > 0) {
        rawPages = split;
        route = 'pdftotext-layout';
      }
    } catch {
      rawPages = [];
    }
  }

  // Fallback to pdf-parse v2 if pdftotext unavailable or failed
  if (rawPages.length === 0) {
    const buffer = fs.readFileSync(filePath);
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      if (Array.isArray(result?.pages) && result.pages.length > 0) {
        rawPages = result.pages.map((p) => String(p?.text || ''));
      } else {
        rawPages = [String(result?.text || '')];
      }
      route = 'pdf-parse';
    } finally {
      await parser.destroy().catch(() => {});
    }
  }

  // Detect scanned / image-only pages needing local OCR
  const scannedIndices = [];
  rawPages.forEach((pText, idx) => {
    const alphaNum = String(pText || '').replace(/[^a-zA-Z0-9]/g, '');
    if (alphaNum.length < MIN_PAGE_TEXT_CHARS) {
      scannedIndices.push(idx);
    }
  });

  let ocrPages = 0;
  let ocrAttempted = false;
  if (scannedIndices.length > 0 && tools.pdftoppm && tools.tesseract) {
    ocrAttempted = true;
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'learnspace-ocr-'));
    try {
      const targetPages = scannedIndices.slice(0, MAX_OCR_PAGES);
      for (const pageIdx of targetPages) {
        try {
          const ocrText = await ocrSinglePdfPage(filePath, pageIdx + 1, tempDir);
          if (ocrText.replace(/[^a-zA-Z0-9]/g, '').length > String(rawPages[pageIdx] || '').replace(/[^a-zA-Z0-9]/g, '').length) {
            rawPages[pageIdx] = ocrText;
            ocrPages++;
          }
        } catch (ocrErr) {
          console.warn(`[PDF OCR] Page ${pageIdx + 1} OCR failed:`, ocrErr.message);
        }
      }
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  if (ocrPages > 0) {
    route = ocrPages === rawPages.length ? 'tesseract-ocr' : `${route}+ocr`;
  }

  return {
    rawPages,
    route,
    scannedPagesDetected: scannedIndices.length,
    ocrPages,
    ocrAttempted
  };
}

/**
 * Splits a single paragraph/block cleanly along sentence boundaries without breaking mid-sentence.
 */
function splitBySentenceBoundary(text, maxChars = 1100, overlapChars = 120) {
  if (text.length <= maxChars) return [text];

  // Keep Markdown tables intact if reasonably sized
  if (text.trim().startsWith('|') && text.length <= maxChars * 1.6) {
    return [text];
  }

  const sentences = text.match(/[^.!?\n]+(?:[.!?]+["']?|\n|$)/g) || [text];
  const pieces = [];
  let current = '';

  for (const rawSent of sentences) {
    const sent = rawSent.trim();
    if (!sent) continue;
    if (current && (current.length + sent.length + 1) > maxChars) {
      pieces.push(current.trim());
      // Carry last sentence (up to overlapChars) into next chunk for continuity
      const overlap = current.length > overlapChars
        ? current.slice(current.length - overlapChars).replace(/^\S+\s+/, '')
        : current;
      current = overlap ? `${overlap} ${sent}` : sent;
    } else {
      current = current ? `${current} ${sent}` : sent;
    }
  }
  if (current.trim()) pieces.push(current.trim());
  return pieces;
}

function textShingleSet(text) {
  const words = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2);
  const shingles = new Set();
  for (let i = 0; i < words.length; i++) {
    shingles.add(words[i]);
    if (i + 1 < words.length) shingles.add(`${words[i]}_${words[i + 1]}`);
  }
  return shingles;
}

function jaccardSimilarity(setA, setB) {
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const x of setA) {
    if (setB.has(x)) inter++;
  }
  return inter / (setA.size + setB.size - inter);
}

/**
 * Builds structure-aware, page-tagged, deduplicated semantic chunks across all pages.
 */
export function buildStructuredChunks(pages, { targetChars = 1050, overlapChars = 120 } = {}) {
  const rawChunks = [];
  let activeMainHeading = 'Document Overview';
  let activeSubHeading = '';

  for (const pageObj of pages) {
    const pageNum = pageObj.pageNumber;
    const blocks = String(pageObj.text || '')
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter(Boolean);

    let buffer = [];
    let bufferLen = 0;

    const flushBuffer = () => {
      if (buffer.length === 0) return;
      const body = buffer.join('\n\n').trim();
      if (!body) {
        buffer = [];
        bufferLen = 0;
        return;
      }
      const sectionPath = activeSubHeading
        ? `${activeMainHeading} > ${activeSubHeading}`
        : activeMainHeading;
      const heading = activeSubHeading || activeMainHeading;

      const pieces = splitBySentenceBoundary(body, targetChars, overlapChars);
      pieces.forEach((piece) => {
        rawChunks.push({
          pageStart: pageNum,
          pageEnd: pageNum,
          pages: [pageNum],
          heading,
          sectionPath,
          hasTable: /\|\s*---/.test(piece),
          text: piece,
          charCount: piece.length,
          estTokens: estimateTokens(piece)
        });
      });

      buffer = [];
      bufferLen = 0;
    };

    for (const block of blocks) {
      const h2 = block.match(/^##\s+(.+)$/);
      const h3 = block.match(/^###\s+(.+)$/);

      if (h2) {
        flushBuffer();
        activeMainHeading = h2[1].trim();
        activeSubHeading = '';
        buffer.push(block);
        bufferLen += block.length;
        continue;
      }
      if (h3) {
        // Keep subheading with parent if current buffer is tiny; otherwise start a fresh focused chunk
        if (bufferLen >= 300) flushBuffer();
        activeSubHeading = h3[1].trim();
        buffer.push(block);
        bufferLen += block.length;
        continue;
      }

      if (bufferLen > 0 && bufferLen + block.length > targetChars) {
        flushBuffer();
      }
      buffer.push(block);
      bufferLen += block.length + 2;
    }

    flushBuffer();
  }

  // Deduplicate near-identical chunks (e.g., repeated syllabus disclaimers or duplicate slide pages)
  const deduped = [];
  const seenShingles = [];
  let duplicatesRemoved = 0;

  for (const chunk of rawChunks) {
    const sh = textShingleSet(chunk.text);
    let isDup = false;
    for (const prev of seenShingles) {
      if (jaccardSimilarity(sh, prev) >= 0.85) {
        isDup = true;
        break;
      }
    }
    if (isDup) {
      duplicatesRemoved++;
      continue;
    }
    seenShingles.push(sh);
    deduped.push({
      id: `c${deduped.length + 1}`,
      index: deduped.length,
      ...chunk,
      fingerprint: crypto.createHash('sha1').update(chunk.text).digest('hex').slice(0, 10)
    });
  }

  return { chunks: deduped, duplicatesRemoved };
}

/**
 * Extracts structured, cleaned, page-referenced text and chunks from PDF (.pdf), TXT (.txt), or Markdown (.md).
 */
export async function extractDocumentText(filePath, originalName = '') {
  const startMs = Date.now();
  const ext = path.extname(originalName || filePath).toLowerCase();

  if (ext === '.txt' || ext === '.md') {
    const raw = fs.readFileSync(filePath, 'utf8');
    const { text: structuredText, headings, tables } = reconstructTablesAndHeadings(raw, 1);
    const pages = [{ pageNumber: 1, text: structuredText, charCount: structuredText.length, ocrUsed: false }];
    const { chunks, duplicatesRemoved } = buildStructuredChunks(pages);

    return {
      text: structuredText,
      pageCount: 1,
      wordCount: countWords(structuredText),
      charCount: structuredText.length,
      pages,
      headings,
      tables,
      chunks,
      extractionRoute: 'plain-text',
      ocrPages: 0,
      scannedPagesDetected: 0,
      headersRemoved: 0,
      footersRemoved: 0,
      duplicatesRemoved,
      extractionMs: Date.now() - startMs
    };
  }

  if (ext === '.pdf') {
    const { rawPages, route, scannedPagesDetected, ocrPages, ocrAttempted } = await extractRawPdfPages(filePath);
    const { pages: strippedPages, headersRemoved, footersRemoved } = stripRepeatedHeadersAndFooters(rawPages);

    const pages = [];
    const allHeadings = [];
    const allTables = [];

    strippedPages.forEach((rawPageText, idx) => {
      const pageNumber = idx + 1;
      const { text: pageClean, headings, tables } = reconstructTablesAndHeadings(rawPageText, pageNumber);
      allHeadings.push(...headings);
      allTables.push(...tables);
      pages.push({
        pageNumber,
        text: pageClean,
        charCount: pageClean.length,
        wordCount: countWords(pageClean),
        ocrUsed: ocrPages > 0 && String(rawPages[idx] || '').length > 0 && scannedPagesDetected > 0
      });
    });

    const combinedText = pages
      .filter((p) => p.text)
      .map((p) => `[Page ${p.pageNumber}]\n${p.text}`)
      .join('\n\n');

    if (!combinedText || combinedText.replace(/[^a-zA-Z0-9]/g, '').length < 20) {
      const ocrHint = ocrAttempted
        ? 'Local OCR ran but could not detect readable text on this scan.'
        : 'Install tesseract-ocr and poppler-utils to enable automatic local OCR for scanned PDFs.';
      throw new Error(`Could not extract readable text from this PDF. ${ocrHint}`);
    }

    const { chunks, duplicatesRemoved } = buildStructuredChunks(pages);

    return {
      text: combinedText,
      pageCount: pages.length,
      wordCount: countWords(combinedText),
      charCount: combinedText.length,
      pages,
      headings: allHeadings,
      tables: allTables,
      chunks,
      extractionRoute: route,
      ocrPages,
      scannedPagesDetected,
      headersRemoved,
      footersRemoved,
      duplicatesRemoved,
      extractionMs: Date.now() - startMs
    };
  }

  throw new Error(`Unsupported document format "${ext}". Please upload a PDF (.pdf), text (.txt), or Markdown (.md) file.`);
}

/**
 * Helper to create a structured document payload from raw pasted teacher text (for parity with PDF extraction).
 */
export function buildStructuredDocFromRawText(rawText) {
  const { text: structuredText, headings, tables } = reconstructTablesAndHeadings(rawText, 1);
  const pages = [{ pageNumber: 1, text: structuredText, charCount: structuredText.length, wordCount: countWords(structuredText), ocrUsed: false }];
  const { chunks, duplicatesRemoved } = buildStructuredChunks(pages);

  return {
    text: structuredText,
    pageCount: 1,
    wordCount: countWords(structuredText),
    charCount: structuredText.length,
    pages,
    headings,
    tables,
    chunks,
    extractionRoute: 'raw-text',
    ocrPages: 0,
    scannedPagesDetected: 0,
    headersRemoved: 0,
    footersRemoved: 0,
    duplicatesRemoved,
    extractionMs: 0
  };
}

/**
 * Backward-compatible trimmer (prefers page/sentence boundaries instead of blind mid-sentence slicing).
 */
export function trimTextForLocalModel(text, maxChars = 6500) {
  const clean = normalizeExtractedText(text);
  if (clean.length <= maxChars) return clean;

  const paragraphs = clean.split(/\n{2,}/).filter(Boolean);
  if (paragraphs.length <= 2) {
    return `${clean.slice(0, Math.floor(maxChars * 0.65))}\n\n[...]\n\n${clean.slice(clean.length - Math.floor(maxChars * 0.3))}`;
  }

  // Uniformly sample paragraphs across the full document so middle topics are never blindly dropped
  const selected = [];
  let usedChars = 0;
  const step = Math.max(1, Math.floor(paragraphs.length / Math.max(4, Math.floor(maxChars / 600))));
  const chosenIndices = new Set();

  for (let i = 0; i < paragraphs.length; i += step) {
    if (usedChars + paragraphs[i].length + 2 <= maxChars) {
      chosenIndices.add(i);
      usedChars += paragraphs[i].length + 2;
    }
  }
  for (let i = 0; i < paragraphs.length; i++) {
    if (!chosenIndices.has(i) && usedChars + paragraphs[i].length + 2 <= maxChars) {
      chosenIndices.add(i);
      usedChars += paragraphs[i].length + 2;
    }
  }

  [...chosenIndices].sort((a, b) => a - b).forEach((idx) => selected.push(paragraphs[idx]));
  return selected.join('\n\n');
}
