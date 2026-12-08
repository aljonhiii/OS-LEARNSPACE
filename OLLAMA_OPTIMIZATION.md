# Local Ollama Document Intelligence & 1.5B Optimization Report

This document records the verified GitHub Agent Skills installed, system/model audit findings, upgraded PDF extraction & local OCR pipeline, local hybrid retrieval & 1.5B Ollama inference optimizations, and measured Before vs After benchmark results on **`qwen2.5:1.5b`**.

---

## 1. Installed & Verified GitHub Agent Skills

All skills were verified against live GitHub repositories, inspected via their `SKILL.md` files before installation, checked for maintenance activity, and installed cleanly into `.agents/skills/` without duplicating existing skills (`frontend-design`, `pdf`, `pptx`, `react-best-practices`, `web-design-guidelines`).

| Category | Skill Directory | Verified Source Repository | Contribution to Implementation |
| :--- | :--- | :--- | :--- |
| **A. PDF & Extraction** | `.agents/skills/pdf-conversion-router/` | `sickn33/agentic-awesome-skills` (`skills/pdf-conversion-router`) | Multi-route PDF classification (`pdftotext -layout` vs `pdf-parse` vs local OCR), table validation, repeated header/footer cleanup |
| **B. Local AI & Ollama** | `.agents/skills/local-llm-expert/` | `sickn33/agentic-awesome-skills` (`skills/local-llm-expert`) | GGUF `Q4_K_M` memory/KV-cache calculus, dynamic `num_ctx`, CPU thread sizing, offline loopback safety |
| **B. Structured JSON** | `.agents/skills/llm-structured-output/` | `sickn33/agentic-awesome-skills` (`skills/llm-structured-output`) | Flattened JSON Schemas with field-level `description`s, strict required properties, validation & retry loops |
| **B. Context Budgets** | `.agents/skills/context-window-management/` | `sickn33/agentic-awesome-skills` (`skills/context-window-management`) | Explicit token budgeting, serial position optimization, preventing context rot & naive truncation |
| **C. RAG Architecture** | `.agents/skills/rag-implementation/` | `wshobson/agents` (`plugins/llm-application-dev/skills/rag-implementation`) | Section/sentence-boundary chunking with overlap, chunk provenance metadata, grounded generation |
| **C. Hybrid Retrieval** | `.agents/skills/hybrid-search-implementation/` | `wshobson/agents` (`plugins/llm-application-dev/skills/hybrid-search-implementation`) | BM25 + lexical/subword vector + optional dense embedding fusion via Reciprocal Rank Fusion (`RRF, k=60`) |
| **B/D. Prompt Patterns** | `.agents/skills/prompt-engineering-patterns/` | `wshobson/agents` (`plugins/llm-application-dev/skills/prompt-engineering-patterns`) | Compact task-specific prompting, eliminating negative-constraint priming on small models |
| **D. AI Evaluation** | `.agents/skills/llm-evaluation/` | `wshobson/agents` (`plugins/llm-application-dev/skills/llm-evaluation`) | Reproducible before/after benchmarking, groundedness scoring, duplicate & citation audits |

### Candidate Skills Evaluated and Intentionally Rejected
- `image-ocr` (`assetfeed/claude-plugins`): Rejected because it sends images to a paid third-party cloud API (`ASSETFEED_API_KEY`). Replaced with 100% local `poppler-utils` + `tesseract-ocr`.
- `lesson-quiz` (`luongnv89/claude-howto`): Rejected because it is hardcoded to a static Claude Code tutorial question bank.
- `lesson-generator` (`dair-ai/dair-academy-plugins`): Rejected because it builds standalone no-backend static HTML demos rather than LMS database-backed curriculum workflows.
- `rag-observability-evals`: Rejected because it requires Kubernetes, Prometheus, and paid OpenAI RAGAS evaluators.

---

## 2. System, Hardware & Model Audit

### Inspected Environment
- **Active Local Model**: `qwen2.5:1.5b` (`Qwen2.5-1.5B-Instruct`, 1,543,714,304 parameters, GGUF `Q4_K_M`, 986 MB on disk)
- **Model Internals (`/api/show`)**: 28 layers, `embedding_length = 1536`, 12 attention heads, 2 KV heads (GQA 6:1), native `context_length = 32768`, `ggml` runner
- **Host Resources**: 12 logical CPU cores, 12 GiB RAM (~10 GiB available in WSL2), Windows host Ollama bridged via `/mnt/c/Windows/System32/curl.exe`
- **Model Path Restoration**: Moved existing `qwen2.5:1.5b` blobs and manifest from `C:\Users\PEKTO_Song\.ollama\models` to `D:\Ollamamodels` (matching `OLLAMA_MODELS`), restoring live detection without re-downloading and freeing ~941 MB on `C:`.

### Local Open-Source System Tools Installed
- `poppler-utils` (`26.01.0`): Provides `pdftotext -layout` (fast layout/table-preserving per-page extraction) and `pdftoppm` (page rasterization for scanned PDFs).
- `tesseract-ocr` (`5.5.0`) + `tesseract-ocr-eng`: Provides 100% local offline OCR fallback for scanned/image-only PDF pages.
- Zero additional npm dependencies or heavy Python runtimes were added.

### Bottlenecks Identified in the Pre-Optimization Implementation
1. Single fixed `pdf-parse` route discarded page numbers, flattened multi-column tables, left repeated running headers/footers and hyphenated line breaks (`context-\nswitching`), and failed completely on scanned image-only PDFs.
2. Naive character slicing (`trimTextForLocalModel`) cut text mid-sentence and dropped middle chapters on large documents, with zero semantic chunking or deduplication.
3. Hardcoded `num_ctx: 8192` allocated `1,310 MB` in Ollama regardless of prompt size and slowed CPU prefill.
4. Monolithic single-shot lesson generation (`168.7s`) lacked streaming feedback and produced zero source-page citations.
5. Single-shot quiz generation produced duplicate questions (`1` pair on 6 questions), zero page references, and zero programmatic answer verification.

---

## 3. Upgraded Pipeline Architecture

### A. Document Extraction & Local OCR (`server/src/services/pdfExtractor.js`)
- **Primary Route**: `pdftotext -layout -enc UTF-8` split by page form-feed (`\f`) preserves exact page boundaries and multi-space column alignments in ~30 ms, with `pdf-parse` v2 automatic fallback.
- **Per-Page Scanned Detection & Local OCR**: Pages with `< 40` selectable alphanumeric characters are rasterized at 200 DPI via `pdftoppm` and recognized locally via `tesseract --psm 6 -l eng` (capped at `PDF_MAX_OCR_PAGES`, default `15`, with strict temp-dir cleanup).
- **Structural Cleanup**:
  - Strips repeated running headers and footers appearing across `>= 50%` of pages and standalone page numbers.
  - Repairs hyphenated line wraps while preserving valid compound hyphens (`context-switching`).
  - Reconstructs aligned multi-column blocks into clean Markdown tables (`| Col | ... |`) and extracts an L1/L2 heading outline with page numbers.
- **Structure-Aware Semantic Chunking & Deduplication**: Splits along headings and sentence boundaries (~1,050 chars, ~120 char sentence overlap) keeping tables intact, tags every chunk with `{ id, pageStart, pageEnd, heading, sectionPath, hasTable, estTokens }`, and drops near-duplicate chunks (`Jaccard >= 0.85`).

### B. Local Hybrid Retrieval & Verification (`server/src/services/retrievalEngine.js`)
- **Hybrid Index (`LocalHybridIndex`)**: Combines BM25 (with 2× heading boost) and subword character-trigram cosine similarity (and optional local Ollama embeddings if an embedding model is already installed—never downloaded automatically) via **Reciprocal Rank Fusion (`RRF, k = 60`)**.
- **Lesson Context Budgeting (`selectContextForLesson`)**: Selects representative chunks across *every* section/page within a strict ~1,450-token 1.5B budget so large PDFs keep full cross-document coverage without context rot.
- **Disjoint Quiz Batch Planning (`buildQuizChunkBatches`)**: Partitions chunks into focused non-overlapping batches and explicitly maps each requested question to a distinct `[p. X | Section]` chunk—avoiding 1.5B "pink elephant" negative-prompt priming across disjoint pages.
- **Programmatic Grounding & Deduplication**: Verifies every lesson section's `source_pages` and every quiz question's `correct_answer`, removes stemmed/lexical duplicates, drops severely ungrounded items, attaches exact `source_page` + `source_excerpt` + `grounding_score`, and embeds `(Source: Page X)` in explanations.

### C. 1.5B-Optimized Streaming Ollama Engine (`server/src/services/ollamaService.js`, `server/src/routes/ai.js`)
- **Dynamic `num_ctx`**: Right-sizes `num_ctx` per call (`1536`–`4096`) to exact `promptTokens + numPredict + margin`, reducing KV cache RAM and speeding up prefill.
- **1.5B Factual Sampling & CPU Tuning**: `temperature: 0.15`, `top_p: 0.85`, `top_k: 30`, `repeat_penalty: 1.08`, `keep_alive: 5m`, `num_thread` auto-tuned to ~75% of logical cores (`min 4, max 8`).
- **Live NDJSON Streaming (`?stream=1`)**: Streams token & stage progress over both native `fetch` and WSL `curl.exe -sSN --no-buffer` to `TeacherLessons.jsx` and `TeacherQuizzes.jsx`, while preserving 100% backward-compatible JSON responses when `?stream=1` is omitted.
- **Synchronized Slide Projection**: Projects presentation-ready slides directly from verified Stage 1 lesson sections (keeping lesson text and PowerPoint `.pptx` slides 100% consistent while eliminating a second full-length LLM pass).

---

## 4. Before vs After Benchmark Results

Measured on the exact same two sample PDFs via `node server/scripts/benchmark-ollama-pipeline.js` (`benchmark-os-6pages.pdf` containing 6 pages, 12 headings, a 4-column table, 6 repeated headers, 6 repeated footers, and hyphenated wraps; plus `benchmark-scanned-acid.pdf`, an image-only scanned PDF):

| Evaluation Metric | Before (Baseline) | After (Optimized) | Improvement / Note |
| :--- | :---: | :---: | :--- |
| **6-Page PDF Extraction Time** | `167 ms` | **`30 ms`** | **5.6× faster (-82.0%)** |
| **Extraction Node RAM Delta / Peak** | `+21.6 MB` (`116.3 MB`) | **`+1.1 MB` (`100.3 MB`)** | **19.6× lower delta (-16.0 MB peak)** |
| **Target Key Facts Extracted** | `12 / 12` (100%) | **`12 / 12` (100%)** | Zero information loss |
| **Page Number Preservation** | `false` | **`true` (Pages 1–6)** | Enables verified citations |
| **Structured Table Reconstruction** | `false` (flattened) | **`true` (Markdown table)** | Preserves row/column alignment |
| **Hyphenated Line Wrap Repair** | `false` | **`true`** | Clean token boundaries |
| **Repeated Header / Footer Noise** | `6` / `6` remaining | **`0` / `0` remaining** | **100% noise eliminated** |
| **Semantic Chunks Indexed** | `0` | **`6` chunks** | Ready for hybrid retrieval |
| **Scanned Image-Only PDF (OCR)** | **Failed (`0 / 4` terms)** | **Passed (`4 / 4` terms, `778 ms`)** | Local Tesseract OCR works offline |
| **Ollama Active Model RAM (`/api/ps`)** | `1,310 MB` | **`1,075 MB`** | **-235 MB (-17.9% RAM)** |
| **Lesson + Slides Generation Time** | `168.7 s` (`168,671 ms`) | **`94.9 s` (`94,949 ms`)** | **-43.7% faster (-73.7 s)** |
| **Lesson Sections w/ Page Citations** | `0 / 6` (0%) | **`6 / 6` (100%)** | Full source provenance |
| **Lesson Topic Coverage / Grounding** | `6 / 6` (`96.4%`) | **`6 / 6` (`90.2%`)** | Full 6-topic coverage + 6 slides |
| **Quiz Questions Generated** | `6 / 6` | **`6 / 6`** | Exact count across all 3 types |
| **Quiz Duplicate Pairs** | `1` duplicate | **`0` duplicates** | **100% duplicate elimination** |
| **Quiz Verified Grounded Answers** | `6 / 6` (unverified) | **`6 / 6` (100% verified)** | Programmatically checked |
| **Quiz Questions w/ Page Citations** | `0 / 6` (0%) | **`6 / 6` (100%)** | Page badge + supporting quote |
| **Quiz Generation Time** | `59.6 s` (1 unverified call) | **`94.2 s`** (2 disjoint batches + verification + top-up) | Deliberate quality trade-off for 0 duplicates & 100% page grounding, with live UI progress streaming |
| **JSON Validity (Lesson & Quiz)** | `true` / `true` | **`true` / `true`** | Hardened with token-aware repair |

---

## 5. Regression & Verification Suites

All existing and enhanced automated tests pass with zero regressions:
- `npm run build` — **Passed** (0 errors)
- `node server/scripts/verify-system.js` — **50 / 50 PASSED**
- `node server/scripts/verify-auth.js` — **37 / 37 PASSED**
- `node server/scripts/verify-lms-v2.js` — **65 / 65 PASSED**
- `node server/scripts/benchmark-ollama-pipeline.js after` — **Passed** (reports stored in `server/scripts/fixtures/`)

### Optional Tuning Environment Variables (`server/.env`)
```env
OLLAMA_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen2.5:1.5b
OLLAMA_TIMEOUT_MS=180000
OLLAMA_KEEP_ALIVE=5m
OLLAMA_NUM_THREAD=8
PDF_MAX_OCR_PAGES=15
```
