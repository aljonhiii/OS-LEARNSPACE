import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { extractDocumentText } from '../src/services/pdfExtractor.js';
import { generateLessonWithOllama, generateQuizWithOllama, getOllamaStatus } from '../src/services/ollamaService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FIXTURE_DIR = path.resolve(__dirname, 'fixtures');
fs.mkdirSync(FIXTURE_DIR, { recursive: true });

/**
 * Generates a realistic multi-page PDF with headings, subtopics, repeated headers/footers,
 * a structured multi-column comparison table, hyphenated wraps, and facts across all 6 pages.
 */
function buildMultiPagePdf(pages) {
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

  // Object 1: Catalog, Object 2: Pages, Object 3: Font Helvetica, Object 4: Font Helvetica-Bold, Object 5: Font Courier
  const pageObjStart = 6;
  const kidsRefs = [];
  const pageObjects = [];

  pages.forEach((pageOps, idx) => {
    const pageObjId = pageObjStart + idx * 2;
    const contentObjId = pageObjId + 1;
    kidsRefs.push(`${pageObjId} 0 R`);

    const stream = pageOps.map((op) => {
      const font = op.font || 'F1';
      const size = op.size || 10;
      return `BT /${font} ${size} Tf ${op.x} ${op.y} Td (${esc(op.text)}) Tj ET`;
    }).join('\n');

    pageObjects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentObjId} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> >>\nendobj\n`,
      `${contentObjId} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`
    );
  });

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    `2 0 obj\n<< /Type /Pages /Kids [${kidsRefs.join(' ')}] /Count ${pages.length} >>\nendobj\n`,
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n',
    ...pageObjects
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

function buildScannedImagePdfFromTextPdf(textPdfPath, outScannedPdfPath) {
  const tmpPrefix = path.join(FIXTURE_DIR, '_tmp_scan');
  execFileSync('pdftoppm', ['-jpeg', '-r', '180', '-singlefile', textPdfPath, tmpPrefix]);
  const jpgPath = `${tmpPrefix}.jpg`;
  const jpgBuf = fs.readFileSync(jpgPath);
  fs.unlinkSync(jpgPath);

  // Read JPEG dimensions from SOF0/SOF2 marker
  let imgW = 1275;
  let imgH = 1650;
  for (let i = 2; i < jpgBuf.length - 8; i++) {
    if (jpgBuf[i] === 0xff && (jpgBuf[i + 1] === 0xc0 || jpgBuf[i + 1] === 0xc2)) {
      imgH = jpgBuf.readUInt16BE(i + 5);
      imgW = jpgBuf.readUInt16BE(i + 7);
      break;
    }
  }

  const parts = [];
  const offsets = [0];
  let byteLen = 0;
  const pushStr = (s) => { const b = Buffer.from(s, 'latin1'); parts.push(b); byteLen += b.length; };
  const pushBuf = (b) => { parts.push(b); byteLen += b.length; };

  pushStr('%PDF-1.4\n');
  const addObj = (id, header, streamBuf = null) => {
    offsets[id] = byteLen;
    pushStr(`${id} 0 obj\n${header}\n`);
    if (streamBuf) {
      pushStr('stream\n');
      pushBuf(streamBuf);
      pushStr('\nendstream\n');
    }
    pushStr('endobj\n');
  };

  addObj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  addObj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  addObj(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /XObject << /Im0 5 0 R >> >> >>');
  const drawCmd = Buffer.from('q\n612 0 0 792 0 0 cm\n/Im0 Do\nQ\n', 'latin1');
  addObj(4, `<< /Length ${drawCmd.length} >>`, drawCmd);
  addObj(5, `<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpgBuf.length} >>`, jpgBuf);

  const xrefPos = byteLen;
  pushStr(`xref\n0 6\n0000000000 65535 f \n`);
  for (let i = 1; i <= 5; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);
  fs.writeFileSync(outScannedPdfPath, Buffer.concat(parts));
}

function createSampleFixtures() {
  const header = 'CS301 Operating Systems - Comprehensive Lecture Packet';
  const makePage = (pageNum, total, bodyOps) => [
    { x: 50, y: 760, font: 'F1', size: 8, text: header },
    ...bodyOps,
    { x: 270, y: 28, font: 'F1', size: 8, text: `Page ${pageNum} of ${total}` }
  ];

  const multiPages = [
    makePage(1, 6, [
      { x: 50, y: 715, font: 'F2', size: 16, text: '1. Operating System Architecture and Process Management' },
      { x: 50, y: 690, font: 'F2', size: 12, text: '1.1 Process Control Block and Lifecycle' },
      { x: 50, y: 670, font: 'F1', size: 10, text: 'An operating system manages hardware resources and isolates concurrent user programs.' },
      { x: 50, y: 654, font: 'F1', size: 10, text: 'Every active process is tracked by a Process Control Block (PCB) storing process ID,' },
      { x: 50, y: 638, font: 'F1', size: 10, text: 'CPU registers, program counter, memory page table pointer, and open file descriptors.' },
      { x: 50, y: 622, font: 'F1', size: 10, text: 'Processes transition across five canonical states: New, Ready, Running, Waiting, and' },
      { x: 50, y: 606, font: 'F1', size: 10, text: 'Terminated. A context switch saves the running PCB state and restores the next PCB.' },
      { x: 50, y: 584, font: 'F2', size: 12, text: '1.2 Threads and Concurrency' },
      { x: 50, y: 564, font: 'F1', size: 10, text: 'Threads within the same process share code, heap memory, and open files, while each' },
      { x: 50, y: 548, font: 'F1', size: 10, text: 'thread maintains its own private stack and register set. Lightweight thread context-' },
      { x: 50, y: 532, font: 'F1', size: 10, text: 'switching avoids flushing the virtual address translation lookaside buffer (TLB).' },
      { x: 50, y: 510, font: 'F1', size: 10, text: 'Kernel-level threads are scheduled directly by the OS kernel across multiple CPU cores.' }
    ]),
    makePage(2, 6, [
      { x: 50, y: 715, font: 'F2', size: 16, text: '2. CPU Scheduling Algorithms and Comparison' },
      { x: 50, y: 690, font: 'F1', size: 10, text: 'The CPU scheduler selects a ready process to execute whenever the processor becomes idle.' },
      { x: 50, y: 674, font: 'F1', size: 10, text: 'Key evaluation metrics include CPU utilization, throughput, turnaround time, waiting time,' },
      { x: 50, y: 658, font: 'F1', size: 10, text: 'and response time. Turnaround time equals completion time minus arrival time.' },
      { x: 50, y: 632, font: 'F2', size: 11, text: 'Table 1: Comparison of Core CPU Scheduling Policies' },
      { x: 50, y: 610, font: 'F3', size: 9, text: 'Algorithm         Preemptive   Main Strength                 Primary Limitation' },
      { x: 50, y: 594, font: 'F3', size: 9, text: 'FCFS              No           Simple FIFO queue             Convoy effect on short jobs' },
      { x: 50, y: 578, font: 'F3', size: 9, text: 'SJF               No           Minimal average wait time     Starvation of long bursts' },
      { x: 50, y: 562, font: 'F3', size: 9, text: 'Round Robin       Yes          Fair interactive response     High switch cost if q tiny' },
      { x: 50, y: 546, font: 'F3', size: 9, text: 'MLFQ              Yes          Adapts to burst behavior      Complex aging parameters' },
      { x: 50, y: 518, font: 'F1', size: 10, text: 'In Round Robin scheduling, selecting a time quantum q between 10 ms and 100 ms keeps' },
      { x: 50, y: 502, font: 'F1', size: 10, text: 'context-switching overhead under 10 percent while guaranteeing bounded response time.' }
    ]),
    makePage(3, 6, [
      { x: 50, y: 715, font: 'F2', size: 16, text: '3. Synchronization and Deadlock Prevention' },
      { x: 50, y: 690, font: 'F2', size: 12, text: '3.1 Critical Sections and Semaphores' },
      { x: 50, y: 670, font: 'F1', size: 10, text: 'A race condition arises when multiple threads read and write shared state concurrently' },
      { x: 50, y: 654, font: 'F1', size: 10, text: 'without synchronization. A valid critical-section protocol must guarantee three properties:' },
      { x: 50, y: 638, font: 'F1', size: 10, text: 'mutual exclusion, progress, and bounded waiting. Binary mutex locks protect single' },
      { x: 50, y: 622, font: 'F1', size: 10, text: 'resources, whereas counting semaphores coordinate pools of N identical resource slots.' },
      { x: 50, y: 596, font: 'F2', size: 12, text: '3.2 Coffman Deadlock Conditions and Banker Algorithm' },
      { x: 50, y: 576, font: 'F1', size: 10, text: 'Deadlock can occur only when all four Coffman conditions hold simultaneously:' },
      { x: 50, y: 560, font: 'F1', size: 10, text: '1) Mutual Exclusion, 2) Hold and Wait, 3) No Preemption, and 4) Circular Wait.' },
      { x: 50, y: 544, font: 'F1', size: 10, text: 'Dijkstra introduced the Banker Algorithm for deadlock avoidance by checking whether' },
      { x: 50, y: 528, font: 'F1', size: 10, text: 'every resource grant leaves the system in a safe execution sequence.' }
    ]),
    makePage(4, 6, [
      { x: 50, y: 715, font: 'F2', size: 16, text: '4. Virtual Memory, Paging, and Page Replacement' },
      { x: 50, y: 690, font: 'F2', size: 12, text: '4.1 Demand Paging and Page Faults' },
      { x: 50, y: 670, font: 'F1', size: 10, text: 'Virtual memory decouples logical process addresses from physical RAM frames using page' },
      { x: 50, y: 654, font: 'F1', size: 10, text: 'tables managed by the Memory Management Unit (MMU). When a process accesses an unmapped' },
      { x: 50, y: 638, font: 'F1', size: 10, text: 'page, the hardware raises a page fault trap so the OS loads the missing page from disk.' },
      { x: 50, y: 622, font: 'F1', size: 10, text: 'Standard page size on x86-64 systems is 4 KiB (4096 bytes) using a 4-level page table.' },
      { x: 50, y: 596, font: 'F2', size: 12, text: '4.2 Page Replacement and Thrashing' },
      { x: 50, y: 576, font: 'F1', size: 10, text: 'Belady Anomaly occurs in FIFO page replacement when allocating more physical frames' },
      { x: 50, y: 560, font: 'F1', size: 10, text: 'paradoxically increases page faults. Least Recently Used (LRU) avoids Belady Anomaly' },
      { x: 50, y: 544, font: 'F1', size: 10, text: 'because it satisfies the stack inclusion property. Thrashing occurs when a process spends' },
      { x: 50, y: 528, font: 'F1', size: 10, text: 'more time paging than executing because its working set exceeds available RAM frames.' }
    ]),
    makePage(5, 6, [
      { x: 50, y: 715, font: 'F2', size: 16, text: '5. File Systems and Storage Journaling' },
      { x: 50, y: 690, font: 'F1', size: 10, text: 'Unix-style file systems such as ext4 store file metadata in fixed-size structures called' },
      { x: 50, y: 674, font: 'F1', size: 10, text: 'inodes. Each inode records ownership, permissions, timestamps, file size, and pointers' },
      { x: 50, y: 658, font: 'F1', size: 10, text: 'to direct, indirect, and double-indirect data blocks, while directory entries map names' },
      { x: 50, y: 642, font: 'F1', size: 10, text: 'to inode numbers. Write-ahead journaling (WAL) records metadata transactions in a log' },
      { x: 50, y: 626, font: 'F1', size: 10, text: 'before updating on-disk structures so crash recovery completes in seconds without fsck.' },
      { x: 50, y: 604, font: 'F1', size: 10, text: 'RAID-0 stripes blocks for speed with zero fault tolerance; RAID-1 mirrors disks; RAID-5' },
      { x: 50, y: 588, font: 'F1', size: 10, text: 'distributes single-disk parity across at least three drives for balanced capacity.' }
    ]),
    makePage(6, 6, [
      { x: 50, y: 715, font: 'F2', size: 16, text: '6. I/O Subsystems, DMA, and Interrupt Handling' },
      { x: 50, y: 690, font: 'F1', size: 10, text: 'Devices communicate with the CPU via polling, hardware interrupts, or Direct Memory' },
      { x: 50, y: 674, font: 'F1', size: 10, text: 'Access (DMA). DMA offloads bulk block transfers directly between device controllers and' },
      { x: 50, y: 658, font: 'F1', size: 10, text: 'main memory, raising a single completion interrupt rather than interrupting per byte.' },
      { x: 50, y: 642, font: 'F1', size: 10, text: 'Linux splits interrupt processing into fast non-blocking top-half handlers and deferred' },
      { x: 50, y: 626, font: 'F1', size: 10, text: 'bottom-half workqueues so high-priority hardware interrupts are never starved.' }
    ])
  ];

  const multiPdfPath = path.join(FIXTURE_DIR, 'benchmark-os-6pages.pdf');
  fs.writeFileSync(multiPdfPath, buildMultiPagePdf(multiPages));

  // Build scanned image-only PDF fixture (Page with zero text objects!)
  const scanSourcePath = path.join(FIXTURE_DIR, '_tmp_scan_src.pdf');
  const scanSourcePdf = buildMultiPagePdf([[
    { x: 60, y: 700, font: 'F2', size: 18, text: 'Scanned Lecture Handout: Database ACID Properties' },
    { x: 60, y: 660, font: 'F1', size: 13, text: 'Atomicity ensures a database transaction executes completely or rolls back.' },
    { x: 60, y: 632, font: 'F1', size: 13, text: 'Consistency preserves all schema integrity constraints before and after commit.' },
    { x: 60, y: 604, font: 'F1', size: 13, text: 'Isolation prevents concurrent transactions from reading uncommitted dirty writes.' },
    { x: 60, y: 576, font: 'F1', size: 13, text: 'Durability guarantees committed data survives power failure via redo logs.' }
  ]]);
  fs.writeFileSync(scanSourcePath, scanSourcePdf);
  const scannedPdfPath = path.join(FIXTURE_DIR, 'benchmark-scanned-acid.pdf');
  buildScannedImagePdfFromTextPdf(scanSourcePath, scannedPdfPath);
  fs.unlinkSync(scanSourcePath);

  return { multiPdfPath, scannedPdfPath };
}

function scoreGrounding(text, sourceLower) {
  const words = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !['this', 'that', 'with', 'from', 'which', 'what', 'when', 'where', 'have', 'into', 'about', 'their', 'there', 'they', 'been', 'will', 'does', 'true', 'false', 'following', 'correct', 'answer', 'based', 'material', 'lesson', 'question'].includes(w));
  if (words.length === 0) return 0;
  const matched = words.filter((w) => sourceLower.includes(w)).length;
  return Math.round((matched / words.length) * 1000) / 10;
}

function computeDuplicateRate(questions) {
  const stems = questions.map((q) =>
    String(q.question_text || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter((w) => w.length > 3)
  );
  let dupes = 0;
  for (let i = 0; i < stems.length; i++) {
    for (let j = i + 1; j < stems.length; j++) {
      const a = new Set(stems[i]);
      const b = new Set(stems[j]);
      if (a.size === 0 || b.size === 0) continue;
      const inter = [...a].filter((x) => b.has(x)).length;
      const union = new Set([...a, ...b]).size;
      if (inter / union >= 0.55) dupes++;
    }
  }
  return dupes;
}

async function main() {
  const label = process.argv[2] || 'baseline';
  const { multiPdfPath, scannedPdfPath } = createSampleFixtures();

  const status = await getOllamaStatus();
  if (!status.available || !status.defaultModel) {
    throw new Error('Ollama model unavailable for benchmark.');
  }

  console.log(`\n=============================================================`);
  console.log(`📊 OLLAMA & PDF PIPELINE BENCHMARK (${label.toUpperCase()})`);
  console.log(`   Model: ${status.defaultModel} | Transport: ${status.transport}`);
  console.log(`=============================================================\n`);

  // 1. Multi-page PDF Extraction Benchmark
  const tExtStart = Date.now();
  const memBefore = process.memoryUsage().rss;
  const extracted = await extractDocumentText(multiPdfPath, 'benchmark-os-6pages.pdf');
  const extMs = Date.now() - tExtStart;
  const memAfterExt = process.memoryUsage().rss;

  const expectedFacts = [
    'Process Control Block',
    'TLB',
    'Convoy effect',
    'Round Robin',
    'Coffman',
    'Banker Algorithm',
    'Belady Anomaly',
    '4096 bytes',
    'inodes',
    'RAID-5',
    'Direct Memory',
    'workqueues'
  ];
  const extLower = extracted.text.toLowerCase();
  const factsFound = expectedFacts.filter((f) => extLower.includes(f.toLowerCase())).length;
  const headerNoiseCount = (extracted.text.match(/CS301 Operating Systems - Comprehensive Lecture Packet/gi) || []).length;
  const footerNoiseCount = (extracted.text.match(/Page \d+ of 6/gi) || []).length;
  const hasPageMarkers = Array.isArray(extracted.pages) && extracted.pages.length === 6;
  const hasTableDetected = Boolean(extracted.tables?.length > 0 || /\|\s*FCFS\s*\|/i.test(extracted.text));
  const hyphenFixed = !extracted.text.includes('context-\nswitching');

  // 2. Scanned PDF OCR Benchmark
  let scannedSuccess = false;
  let scannedFactsFound = 0;
  let scannedMs = 0;
  let scannedError = null;
  const tScanStart = Date.now();
  try {
    const scanRes = await extractDocumentText(scannedPdfPath, 'benchmark-scanned-acid.pdf');
    scannedMs = Date.now() - tScanStart;
    scannedSuccess = true;
    const sl = scanRes.text.toLowerCase();
    scannedFactsFound = ['atomicity', 'consistency', 'isolation', 'durability'].filter((k) => sl.includes(k)).length;
  } catch (err) {
    scannedMs = Date.now() - tScanStart;
    scannedError = err.message;
  }

  // 3. Lesson Generation Benchmark
  const tLesStart = Date.now();
  let lessonValidJson = false;
  let lessonData = null;
  let lessonError = null;
  try {
    lessonData = await generateLessonWithOllama({
      text: extracted.text,
      extractedDoc: extracted,
      sourceName: 'benchmark-os-6pages.pdf',
      model: status.defaultModel,
      includeSlides: true
    });
    lessonValidJson = true;
  } catch (err) {
    lessonError = err.message;
  }
  const lessonMs = Date.now() - tLesStart;

  const lessonTextAll = lessonData
    ? [lessonData.title, lessonData.description, lessonData.content, ...(lessonData.slides || []).map((s) => `${s.title} ${(s.bullets || []).join(' ')}`)].join(' ')
    : '';
  const lessonTopicsCovered = ['process', 'schedul', 'deadlock', 'virtual memory', 'inode', 'dma'].filter((k) =>
    lessonTextAll.toLowerCase().includes(k)
  ).length;
  const lessonSourceRefsCount = lessonData
    ? (lessonData.sections || []).filter((s) => (Array.isArray(s.source_pages) && s.source_pages.length > 0) || /\[p\.\s*\d+/i.test(s.explanation || '')).length
    : 0;
  const lessonGroundingPct = lessonData ? scoreGrounding(lessonTextAll, extLower) : 0;

  // 4. Quiz Generation Benchmark (6 questions across all 3 types)
  const tQuizStart = Date.now();
  let quizValidJson = false;
  let quizData = null;
  let quizError = null;
  try {
    quizData = await generateQuizWithOllama({
      text: extracted.text,
      extractedDoc: extracted,
      sourceName: 'benchmark-os-6pages.pdf',
      model: status.defaultModel,
      numQuestions: 6,
      questionTypes: ['multiple_choice', 'true_false', 'identification'],
      difficulty: 'intermediate'
    });
    quizValidJson = true;
  } catch (err) {
    quizError = err.message;
  }
  const quizMs = Date.now() - tQuizStart;

  const qList = quizData?.questions || [];
  const quizDupes = computeDuplicateRate(qList);
  const quizPageRefs = qList.filter((q) => q.source_page || /page\s*\d+|p\.\s*\d+/i.test(q.explanation || '')).length;
  const quizGroundedAnswers = qList.filter((q) => {
    if (q.question_type === 'true_false') return scoreGrounding(q.question_text, extLower) >= 40;
    const ans = String(q.correct_answer || '').toLowerCase().trim();
    return ans.length >= 2 && (extLower.includes(ans) || scoreGrounding(ans, extLower) >= 50);
  }).length;
  const quizAvgGrounding = qList.length > 0
    ? Math.round((qList.reduce((acc, q) => acc + scoreGrounding(`${q.question_text} ${q.correct_answer || ''} ${q.explanation || ''}`, extLower), 0) / qList.length) * 10) / 10
    : 0;

  // Check active Ollama RAM footprint via /api/ps
  let ollamaLoadedRamMb = null;
  try {
    const psOut = execFileSync('/mnt/c/Windows/System32/curl.exe', ['-s', 'http://127.0.0.1:11434/api/ps'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8');
    const ps = JSON.parse(psOut);
    if (ps?.models?.[0]?.size) {
      ollamaLoadedRamMb = Math.round(ps.models[0].size / (1024 * 1024));
    }
  } catch {
    // ignore
  }

  const report = {
    label,
    timestamp: new Date().toISOString(),
    model: status.defaultModel,
    extraction: {
      timeMs: extMs,
      rssDeltaMb: Math.round(((memAfterExt - memBefore) / (1024 * 1024)) * 10) / 10,
      peakRssMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10,
      charCount: extracted.charCount,
      pageCount: extracted.pageCount,
      factsPreserved: `${factsFound}/${expectedFacts.length}`,
      factsPct: Math.round((factsFound / expectedFacts.length) * 100),
      pageMetadataPreserved: hasPageMarkers,
      tableStructured: hasTableDetected,
      hyphenRepaired: hyphenFixed,
      headerNoiseRemaining: headerNoiseCount,
      footerNoiseRemaining: footerNoiseCount,
      chunksCount: extracted.chunks?.length || 0,
      ocrPagesUsed: extracted.ocrPages || 0
    },
    scannedPdfOcr: {
      success: scannedSuccess,
      timeMs: scannedMs,
      acidTermsFound: `${scannedFactsFound}/4`,
      error: scannedError
    },
    lessonGeneration: {
      validJson: lessonValidJson,
      timeMs: lessonMs,
      sectionsCount: lessonData?.sections?.length || 0,
      slidesCount: lessonData?.slides?.length || 0,
      topicsCoveredOf6: `${lessonTopicsCovered}/6`,
      sectionsWithPageRefs: `${lessonSourceRefsCount}/${lessonData?.sections?.length || 0}`,
      groundingScorePct: lessonGroundingPct,
      error: lessonError
    },
    quizGeneration: {
      validJson: quizValidJson,
      timeMs: quizMs,
      questionsGenerated: qList.length,
      duplicatePairs: quizDupes,
      groundedAnswers: `${quizGroundedAnswers}/${qList.length}`,
      groundedAnswerPct: qList.length > 0 ? Math.round((quizGroundedAnswers / qList.length) * 100) : 0,
      questionsWithPageRefs: `${quizPageRefs}/${qList.length}`,
      avgGroundingScorePct: quizAvgGrounding,
      typesPresent: [...new Set(qList.map((q) => q.question_type))],
      error: quizError
    },
    resources: {
      nodeRssMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10,
      ollamaLoadedRamMb
    }
  };

  console.log(JSON.stringify(report, null, 2));
  const outPath = path.join(FIXTURE_DIR, `benchmark-${label}.json`);
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`\nSaved benchmark report to: ${outPath}`);
}

main().catch((err) => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});
