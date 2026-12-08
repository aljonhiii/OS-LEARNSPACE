# LearnSpace LMS Enhancements (v2)

This document summarizes all newly implemented features, database migrations, local Ollama AI workflows, agent skills, file storage security, verification tests, and current limitations added to LearnSpace while preserving all existing functionality.

---

## 1. Installed Agent Skills

Official, maintained agent skills were installed into `.agents/skills/` and followed throughout development:

| Skill | Source | Purpose |
| :--- | :--- | :--- |
| `frontend-design` | `anthropics/skills` | Clean, intentional educational UI design without generic dashboard clutter |
| `pdf` | `anthropics/skills` | PDF parsing, validation, and reliable inline preview handling |
| `pptx` | `anthropics/skills` | Clean 16:9 PowerPoint generation via `pptxgenjs` (safe fonts, zero `#` hex prefixes, fresh options objects, speaker notes) |
| `react-best-practices` | `vercel-labs/agent-skills` | React hook isolation, avoiding cascading re-renders, stable refs for monitoring |
| `web-design-guidelines` | `vercel-labs/agent-skills` | Accessibility, tabular numerals (`tabular-nums`), clear form/modal ergonomics |

---

## 2. Newly Implemented Features

### A. Teacher Portal — Course Management (`src/pages/teacher/TeacherCourses.jsx`)
- Create and edit courses with **cover image file upload**, live preview before saving, and one-click cover replacement (`multipart/form-data`, PNG/JPEG/WebP/GIF up to 5 MB with magic-byte validation).
- Added **subject** and **assigned section** metadata fields.
- Automatic creation of a default section, unique **class code**, and default 100% grading categories on course creation.
- **Class Codes & Sections Modal**: create additional sections, generate/copy/regenerate/enable/disable class codes, and view enrolled students per section.
- Strict course ownership enforcement (`verifyTeacherCourseAccess`) prevents teachers from modifying courses they do not own or co-teach.

### B. Teacher Portal — Module Management (`src/pages/teacher/TeacherModules.jsx`)
- Create, edit, delete, and reorder (`PUT /api/courses/:id/modules/reorder`) course modules.
- Upload a **PDF document** per module with **live inline PDF preview before saving** (`URL.createObjectURL`).
- Preview uploaded module PDFs inline directly inside module cards and `TeacherWorkspace` via `PdfPreviewModal`.
- Replace or remove module PDFs cleanly (removes superseded physical files from disk).

### C. Teacher Portal — Lesson Management, Local Ollama AI & PPTX (`src/pages/teacher/TeacherLessons.jsx`, `src/pages/LessonViewer.jsx`)
- **Student Lesson Previewer**: teachers can preview lessons exactly as students will see them (`LessonPreviewRenderer`) before publishing, with Draft / Published status workflow.
- **Local Ollama AI Lesson Generator** (`POST /api/ai/generate-lesson`):
  - Dynamically inspects locally installed Ollama models (`GET /api/ai/status`) — zero paid external APIs.
  - Extracts text from uploaded `.pdf`, `.txt`, or `.md` files (`pdf-parse` v2 `PDFParse`).
  - Generates structured, source-grounded lesson sections, learning objectives, estimated reading duration, Markdown content, and presentation slides.
  - Generates downloadable 16:9 **PowerPoint (`.pptx`)** decks (`pptxgenjs` v4) when material is suitable for slides, and supports rebuilding `.pptx` decks after teacher edits (`POST /api/ai/generate-pptx`).
  - **Teacher-in-the-loop**: AI output is always returned as an editable draft (`draftOnly: true`) and is **never** auto-published without teacher review and approval.
  - Approving a lesson with a generated presentation automatically registers the `.pptx` in `learning_materials` linked to the exact Course → Module → Lesson.

### D. Teacher & Student Portal — Assignments (`src/pages/teacher/TeacherAssignments.jsx`, `src/pages/student/StudentAssignments.jsx`)
- Added **external URL / reference link** (`reference_url`, validated to `http://` or `https://`), **optional file attachment upload**, **exact due date & time**, **maximum score**, and **submission requirements**.
- Students see a direct **"Open Reference Link"** button on each assignment card, can preview/download instructor attachments, and can upload real deliverable files (`multipart/form-data`) alongside text/URL write-ups.

### E. AI Quiz Generation & Transparent Attempt Monitoring (`src/pages/teacher/TeacherQuizzes.jsx`, `src/pages/student/StudentQuizzes.jsx`)
- **Local Ollama PDF-to-Quiz Generator** (`POST /api/ai/generate-quiz`):
  - Extracts PDF text and generates editable **Multiple Choice**, **True / False**, and **Identification** questions grounded in the document.
  - Teachers review, edit, add/delete questions, configure duration, passing score, max attempts, and attempt monitoring policies, then save as **Draft** or **Publish**.
- **Transparent Attempt Monitoring**:
  - Pre-quiz disclosure modal explains monitoring rules and fairness guarantees upfront.
  - Detects tab switches (`visibilitychange`) and window focus loss (`blur` with 250ms confirmation delay and 2500ms cross-event deduplication) inside a stable `useEffect` isolated from React state re-renders so ordinary component re-renders never trigger false violations.
  - Logs every event with a timestamp in `quiz_violation_events` and displays live violation counts and clear warning banners.
  - Enforces teacher-configured limits (`warn`, `auto_submit`, or `lock`).
  - **Fairness separation**: page refreshes (resumed via `sessionToken` in `sessionStorage` with cached draft answers) and network drops (`network_offline` / `network_online`) are recorded separately with `is_violation = FALSE` and do **not** count against the student's violation limit.
  - Teachers inspect student attempts and complete timestamped event logs via `GET /api/quizzes/:id/attempts`.

### F. Centralized Learning Materials Management (`src/pages/teacher/TeacherMaterials.jsx`, `src/pages/student/StudentMaterials.jsx`)
- Relational **Course → Module → Lesson** folder hierarchy backed by foreign keys (`course_id`, `module_id`, `lesson_id`) rather than fragile folder-name parsing.
- Teachers upload single or multiple files per lesson, preview PDFs before uploading, rename, move between modules/lessons, replace files, delete files, and toggle **Student Visibility (`is_visible`)** and **Download Permission (`allow_download`)**.
- Students browse enrolled visible materials in either **Folder Tree View** or **Table View**, preview PDFs inline via `PdfPreviewModal`, and download only when `allow_download` is enabled (backend enforces HTTP 403 on `?download=1` for view-only files and HTTP 403 on hidden materials).

### G. Student Portal & Google Classroom Class Code Enrollment (`src/pages/student/StudentMyCourses.jsx`, `src/pages/student/StudentCatalog.jsx`)
- Students enter a teacher's unique class code (`POST /api/class-codes/join`) to join the exact course and section.
- Validates code existence, active status, expiration, and course publication status; prevents duplicate enrollment (`HTTP 409`); shows enrollment confirmation and redirects the student directly into the joined course.
- `StudentDashboard` computes real lesson progress and next incomplete lesson from MariaDB with a quick **"Join Class with Code"** action.

### H. Configurable Weighted Grading System & Audit Trail (`src/pages/teacher/TeacherGradebook.jsx`, `src/pages/student/StudentGrades.jsx`)
- Teachers configure custom grading categories and weights per course (e.g., Assignments 20%, Quizzes 30%, Activities 20%, Examinations 30% — validated to total **100%**).
- Add custom **Activity**, **Examination**, or **Custom** gradebook columns (`POST /api/gradebook/items/:courseId`).
- Manually enter or override scores and add instructor remarks across assignments, quizzes, activities, and examinations (`PUT /api/gradebook/scores/:courseId`).
- Automatically computes category averages, normalized weighted final percentages, and letter grades.
- Every grade modification records an immutable audit row in `grade_change_logs` (`previous_score`, `new_score`, `previous_remarks`, `new_remarks`, `modified_by`, timestamp).
- Students view their weighted course grades, grading system breakdown, and instructor remarks via `GET /api/gradebook/my-grades`.

---

## 3. Database Schema Changes

Applied via idempotent migration script [`server/scripts/migrate-lms-v2.js`](server/scripts/migrate-lms-v2.js) (also invoked by `npm run migrate` and `npm run init-db`), expanding `app_db` from 27 to **34 relational tables**:

### New Tables
- `course_sections` — Course sections (`course_id`, `name`, `schedule`, `room`, `created_by`)
- `class_codes` — Unique join codes (`course_id`, `section_id`, `teacher_id`, `code`, `is_active`, `expires_at`, `usage_count`)
- `quiz_violation_events` — Timestamped monitoring & telemetry events (`attempt_id`, `quiz_id`, `student_id`, `event_type`, `is_violation`, `duration_ms`, `details`, `occurred_at`)
- `grade_categories` — Configurable weighted grading categories per course (`course_id`, `name`, `category_type`, `weight`, `position`)
- `grade_items` — Custom Activities / Examinations / gradebook columns (`course_id`, `category_id`, `title`, `item_type`, `max_score`, `due_at`)
- `student_grades` — Unified manual/overridden grades & remarks (`course_id`, `student_id`, `grade_item_id`, `source_type`, `source_id`, `score`, `max_score`, `remarks`, `updated_by`)
- `grade_change_logs` — Immutable grade modification audit log (`course_id`, `student_id`, `source_type`, `source_id`, `item_title`, `previous_score`, `new_score`, `previous_remarks`, `new_remarks`, `modified_by`, `created_at`)

### Extended Existing Tables
- `courses`: `subject`, `section_name`, `cover_image_path`
- `modules`: `document_title`, `document_path`, `document_original_name`, `document_size`
- `lessons`: `learning_objectives`, `presentation_slides`, `presentation_material_id`, `ai_generated`, `ai_model`, `source_document_name`
- `learning_materials`: `module_id`, `storage_path`, `original_filename`, `mime_type`, `is_visible`, `allow_download`
- `assignments`: `reference_url`, `attachment_path`, `attachment_name`, `attachment_mime`, `submission_requirements`, `grade_category_id`
- `submissions`: `attachment_path`, `attachment_mime`
- `quizzes`: `monitoring_enabled`, `max_violations`, `violation_action`, `grade_category_id`, `ai_generated`, `ai_model`
- `questions`: `correct_answer` (for Identification / short-answer auto-grading)
- `quiz_attempts`: `violation_count`, `locked_reason`, `session_token`, `last_heartbeat_at` + expanded `status` enum (`in_progress`, `submitted`, `graded`, `auto_submitted`, `locked`)
- `enrollments`: `section_id`, `joined_via_code`

---

## 4. Local Ollama Setup & Environment Variables

### Environment Variables (`server/.env`)
```env
PORT=5000
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=learnspace_user
DB_PASSWORD=learnspace_dev_pass
DB_NAME=app_db
JWT_SECRET=learnspace-secret-key-2026

# Local Ollama AI Configuration (no paid API keys required)
OLLAMA_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen2.5:1.5b
OLLAMA_TIMEOUT_MS=180000
MAX_UPLOAD_MB=25
```

### Model Detection & WSL2 Windows-Host Bridge
- On startup and in the AI Studio, `server/src/services/ollamaService.js` queries `/api/tags` to inspect locally installed models (currently detecting `qwen2.5:1.5b`).
- If `OLLAMA_MODEL` is omitted or not installed, LearnSpace automatically selects the first available local model.
- When running inside WSL2 with Ollama hosted on Windows (`127.0.0.1:11434`), `ollamaService.js` attempts a direct HTTP `fetch` first and automatically falls back to bridging via `/mnt/c/Windows/System32/curl.exe` if NAT blocks direct localhost access—requiring no Windows firewall modifications.
- To install a larger or additional model for richer lessons/quizzes:
  ```bash
  ollama pull qwen2.5:7b
  # or llama3.2:3b, mistral, etc.
  ```
  Then select the model directly in the Teacher Lesson Studio or Quiz Studio dropdown (or update `OLLAMA_MODEL` in `server/.env`).

---

## 5. Verification Summary

All automated verification suites pass cleanly against live MariaDB, local file storage, and local Ollama (`qwen2.5:1.5b`):

| Suite | Command | Result |
| :--- | :--- | :--- |
| Frontend Production Build | `npm run build` | Passed (0 errors) |
| Legacy Full-Stack Regression Suite | `node server/scripts/verify-system.js` | **50 / 50 PASSED** |
| Authentication & RBAC Suite | `node server/scripts/verify-auth.js` | **37 / 37 PASSED** |
| LMS v2 End-to-End & Live Ollama Suite | `node server/scripts/verify-lms-v2.js` | **65 / 65 PASSED** |

---

## 6. Known Limitations & Operational Notes

1. **Scanned / Image-Only PDFs**: Scanned PDFs are now automatically detected per page and processed locally via `pdftoppm` + `tesseract-ocr` (up to `PDF_MAX_OCR_PAGES`, default 15 pages). Extremely blurry/handwritten scans may still require manual text cleanup. See [OLLAMA_OPTIMIZATION.md](OLLAMA_OPTIMIZATION.md) for the full extraction, hybrid retrieval, 1.5B tuning, and Before/After benchmark report.
2. **Compact Local Model Behavior**: Small quantized models such as `qwen2.5:1.5b` run fast on CPU/consumer GPUs (~30–60s per request), so inputs are cleanly truncated (~7,500 characters) to preserve accuracy and latency. Teachers should always review and refine AI-generated drafts before publishing (auto-publishing is intentionally disabled).
3. **Browser `.pptx` Rendering**: Generated PowerPoint decks are rendered interactively slide-by-slide inside `LessonPreviewRenderer` and `LessonViewer` using the structured slide data, while the `.pptx` binary itself opens in Microsoft PowerPoint, LibreOffice Impress, or Google Slides upon download.
4. **Browser Monitoring Scope**: Browser-level `visibilitychange` and `blur` listeners can detect tab switches and window focus changes within the browser, but cannot inspect external devices or dual-monitor viewing. Monitoring is intentionally designed to be transparent and assistive rather than claiming definitive proof of cheating.
5. **Local Disk Storage**: Uploaded files are stored under `server/uploads/` (gitignored) with randomized UUID filenames, extension allowlists, and magic-byte validation. For multi-server production deployments, swap `fileStorage.js` to S3-compatible object storage.
