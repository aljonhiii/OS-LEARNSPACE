# LearnSpace — Full-Stack Learning Management System (LMS) with Local Ollama AI

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![React](https://img.shields.io/badge/Frontend-React%2019%20%7C%20Vite%208%20%7C%20TailwindCSS%20v4-blue)](https://react.dev/)
[![Node.js](https://img.shields.io/badge/Backend-Node.js%20%7C%20Express-green)](https://nodejs.org/)
[![Database](https://img.shields.io/badge/Database-MariaDB%2010.6%2B%20%7C%2011.x-teal)](https://mariadb.org/)
[![Local AI](https://img.shields.io/badge/Local%20AI-Ollama%20%28qwen2.5%3A1.5b%29-purple)](https://ollama.com/)
[![Security](https://img.shields.io/badge/Security-Bcrypt%20%7C%20JWT%20%7C%20RBAC-indigo)](https://jwt.io/)

**LearnSpace** is a full-stack, database-driven Learning Management System (LMS) built with **React 19**, **Vite**, **Tailwind CSS v4**, **Node.js / Express**, **MariaDB**, and **100% local Ollama AI** (zero paid external AI APIs).

It delivers authentic MariaDB-backed authentication, strict Role-Based Access Control (RBAC), real-time Messenger-style student–instructor chat, inline PDF and 16:9 PowerPoint (`.pptx`) slide previews, verified progress certificates with social sharing, and a local 1.5B AI lesson, slide deck, and quiz generation pipeline across three distinct portals: **Administrator**, **Teacher / Faculty Instructor**, and **Student Scholar**.

---

## Table of Contents
1. [What to Download & Prerequisites](#-what-to-download--prerequisites)
2. [Step-by-Step Installation & Setup](#-step-by-step-installation--setup)
3. [Local Ollama AI & PDF/OCR Setup](#-local-ollama-ai--pdfocr-setup)
4. [Database Initialization & Migrations](#-database-initialization--migrations)
5. [Running the Application](#-running-the-application)
6. [Demo Accounts](#-demo-accounts)
7. [Key Features by Role](#-key-features-by-role)
8. [VirtualBox / Ubuntu VM Remote MariaDB Setup](#-virtualbox--ubuntu-vm-remote-mariadb-setup)
9. [Automated Verification & Benchmark Suites](#-automated-verification--benchmark-suites)
10. [Project Architecture & Agent Skills](#-project-architecture--agent-skills)
11. [Security & Access Control](#-security--access-control)

---

## 📦 What to Download & Prerequisites

Download and install the following software before running LearnSpace locally:

### Required Downloads

| Software | Minimum Version | Purpose | Official Download |
| :--- | :--- | :--- | :--- |
| **Git** | Latest | Clone and manage the repository | [git-scm.com/downloads](https://git-scm.com/downloads) |
| **Node.js & npm** | Node.js `v18+` (`v20+` LTS recommended), npm `v9+` | Runs Vite frontend & Express backend API | [nodejs.org](https://nodejs.org/) |
| **MariaDB Server** *(or MySQL)* | MariaDB `10.6+` / `11.x` *(or MySQL `8.0+`)* | Relational database (`36` normalized tables) | [mariadb.org/download](https://mariadb.org/download/) |
| **Ollama** | Latest | Runs local AI models offline on CPU/GPU (no paid API keys) | [ollama.com/download](https://ollama.com/download) |
| **Ollama Model (`qwen2.5:1.5b`)** | ~`941 MB` (`Q4_K_M`) | Default lightweight model for Lesson, Slide & Quiz AI | Downloaded via `ollama pull qwen2.5:1.5b` |

### Recommended Downloads (Enhanced PDF Table Extraction & Scanned-PDF OCR)

LearnSpace includes a multi-route PDF pipeline that automatically preserves tables, headings, and page citations, and runs OCR on scanned image-only PDFs when these lightweight open-source utilities are installed:

| Tool | Purpose | Ubuntu / Debian / WSL | macOS (Homebrew) | Windows |
| :--- | :--- | :--- | :--- | :--- |
| **Poppler (`pdftotext`, `pdftoppm`)** | Layout-preserving per-page PDF extraction, Markdown tables, & page rendering | `sudo apt install -y poppler-utils` | `brew install poppler` | [Poppler for Windows](https://github.com/oschwartz10612/poppler-windows/releases) (add `Library/bin` to `PATH`) |
| **Tesseract OCR (`tesseract`)** | Automatic OCR fallback for scanned/image-only PDFs | `sudo apt install -y tesseract-ocr tesseract-ocr-eng` | `brew install tesseract` | [UB-Mannheim Tesseract Installer](https://github.com/UB-Mannheim/tesseract/wiki) |

> **Note:** If `poppler-utils` or `tesseract-ocr` are not installed, LearnSpace automatically falls back cleanly to its built-in Node.js `pdf-parse` extractor for digital PDFs.

### Recommended Hardware
- **RAM:** 8 GB minimum (16 GB recommended when running MariaDB, Vite, Express, and local Ollama simultaneously).
- **Disk Space:** ~2 GB free (for Node packages, MariaDB data, and the ~941 MB `qwen2.5:1.5b` model).

---

## 💻 Step-by-Step Installation & Setup

### 1. Clone the Repository
```bash
git clone https://github.com/aljonhiii/OS-LEARNSPACE.git
cd OS-LEARNSPACE
```

### 2. Install Frontend & Backend Node Dependencies
Install packages for both the root React/Vite app and the Express `server/` backend:
```bash
# 1. Install root (frontend + concurrently) dependencies
npm install

# 2. Install Express backend dependencies
cd server
npm install
cd ..
```

### 3. Install Poppler & Tesseract OCR (Ubuntu / Debian / WSL)
```bash
sudo apt update
sudo apt install -y poppler-utils tesseract-ocr tesseract-ocr-eng
```
Verify installation:
```bash
pdftotext -v
tesseract --version
```

### 4. Configure Environment Variables
Copy the example environment file into `server/.env`:
```bash
cp server/.env.example server/.env
```

Edit `server/.env` with your local MariaDB and Ollama configuration:
```env
# Express Backend Port
PORT=5000

# MariaDB / MySQL Database Connection
DB_HOST=127.0.0.1       # Use localhost/127.0.0.1 or your VM IP (e.g. 192.168.1.32)
DB_PORT=3306
DB_USER=learnspace_user
DB_PASSWORD=your_secure_password
DB_NAME=app_db

# JWT Authentication Secret
JWT_SECRET=learnspace-secret-key-2026

# Local Ollama AI Configuration (no external paid APIs required)
OLLAMA_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen2.5:1.5b
OLLAMA_TIMEOUT_MS=180000
OLLAMA_KEEP_ALIVE=5m
OLLAMA_NUM_THREAD=8
PDF_MAX_OCR_PAGES=15

# Upload Limit (MB)
MAX_UPLOAD_MB=25
```

---

## 🤖 Local Ollama AI & PDF/OCR Setup

### 1. Install Ollama & Pull the Recommended 1.5B Model
1. Download and install Ollama from **[https://ollama.com/download](https://ollama.com/download)**.
2. Start Ollama (on Windows/macOS the tray app starts automatically; on Linux run `ollama serve`).
3. Download the lightweight `qwen2.5:1.5b` model (~941 MB):
   ```bash
   ollama pull qwen2.5:1.5b
   ```
4. Verify Ollama is reachable and lists the model:
   ```bash
   curl http://127.0.0.1:11434/api/tags
   ```

### 2. Optional: Store Ollama Models on a Secondary Drive (Windows)
If your `C:` drive has limited space, set the `OLLAMA_MODELS` user environment variable (e.g. `D:\Ollamamodels`), restart Ollama, and pull or move your models there.

### 3. Running LearnSpace in WSL2 with Ollama Installed on Windows
LearnSpace automatically detects when it is running inside **WSL2** and seamlessly bridges requests to Windows-hosted Ollama on `127.0.0.1:11434` (via native HTTP or `curl.exe` fallback) — no extra proxy setup required.

> See **[OLLAMA_OPTIMIZATION.md](OLLAMA_OPTIMIZATION.md)** for full benchmarks and technical details of the 1.5B PDF extraction, hybrid retrieval, streaming JSON repair, and source-grounding pipeline.

---

## 🗄 Database Initialization & Migrations

### 1. Start MariaDB and Create Database & User
On Ubuntu / WSL:
```bash
sudo apt install -y mariadb-server
sudo service mariadb start
sudo mariadb -u root
```
Run inside the MariaDB prompt:
```sql
CREATE DATABASE IF NOT EXISTS app_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'learnspace_user'@'localhost' IDENTIFIED BY 'your_secure_password';
CREATE USER IF NOT EXISTS 'learnspace_user'@'127.0.0.1' IDENTIFIED BY 'your_secure_password';
GRANT ALL PRIVILEGES ON app_db.* TO 'learnspace_user'@'localhost';
GRANT ALL PRIVILEGES ON app_db.* TO 'learnspace_user'@'127.0.0.1';
FLUSH PRIVILEGES;
EXIT;
```
*(Make sure `DB_USER` and `DB_PASSWORD` in `server/.env` match.)*

### 2. Initialize Schema, Seed Demo Data & Apply Migrations
Run the automated initializer (creates all **36 tables**, seeds demo accounts/courses, and runs both LMS v2 and v3 migrations automatically):
```bash
npm run init-db
```

If you already imported [`schema.sql`](schema.sql) earlier and only want to apply the latest idempotent schema upgrades (course covers, class codes, weighted gradebook, quiz monitoring, achievements/certificates, and real-time Messenger tables):
```bash
npm run migrate
```

---

## 🚀 Running the Application

Start both the Express API and Vite React frontend concurrently from the repository root:
```bash
npm run dev
```

This starts:
- **Express Backend API:** `http://localhost:5000` (health check: `http://localhost:5000/api/health`)
- **Vite React Frontend:** `http://localhost:5173`

Or run them in separate terminals:
```bash
# Terminal 1 — Backend API (auto-reloads on edit)
npm run server

# Terminal 2 — Frontend Client
npm run client
```

Open **[http://localhost:5173](http://localhost:5173)** in your browser.

---

## 🔑 Demo Accounts

All accounts are pre-seeded in MariaDB with `bcrypt`-hashed passwords:

| Role | Account Name | Email | Password | Portal |
| :--- | :--- | :--- | :--- | :--- |
| **Administrator** | Elena Rostova | `admin@learnspace.edu` | `password123` | System Administrator Portal |
| **Teacher / Faculty** | Cameron Williamson | `cameron@learnspace.edu` | `password123` | Faculty Instructor Portal |
| **Student Scholar** | Jane Cooper | `jane.cooper@learnspace.edu` | `password123` | Student Scholar Portal |
| **Student Scholar** | Floyd Miles | `floyd.miles@learnspace.edu` | `password123` | Student Scholar Portal |
| **Student Scholar** | Leslie Alexander | `leslie.alexander@learnspace.edu` | `password123` | Student Scholar Portal |
| **Student Scholar** | Alex Johnson | `student.alex@learnspace.edu` | `password123` | Student Scholar Portal |

---

## ✨ Key Features by Role

### 1. Administrator Portal
- **Executive Dashboard, Users, Students & Teachers:** Provision accounts, toggle active/suspended status, reset passwords, and inspect institutional KPIs.
- **Courses, Categories & Enrollments:** Manage catalog visibility, course categories, and cohort enrollments.
- **Campus Announcements, Reports, Settings & Audit Logs:** Broadcast announcements, view immutable audit logs, and manage institutional preferences.

### 2. Faculty / Instructor Portal
- **Course Management & Google Classroom Class Codes:** Upload/replace course cover images, manage sections, and generate/regenerate/disable class join codes.
- **Module Management with PDF Preview:** Create, edit, reorder modules, and attach module PDF packets with live pre-save preview.
- **Lesson Studio + Local Ollama AI & Inline `.pptx` Deck Preview:** Author Markdown lessons with live student preview, or upload PDF/TXT/MD readings so local Ollama (`qwen2.5:1.5b`) generates source-cited lessons and 16:9 PowerPoint (`.pptx`) decks with an inline browser slide viewer (never auto-published without teacher approval).
- **Centralized Learning Materials:** Multi-file uploads organized under **Course → Module → Lesson**, inline PDF & `.pptx` slide deck previews, visibility toggles, and download locks.
- **Assignment Hub & Submissions Grading:** Reference URLs, file attachments, submission requirements, inline preview/download of student deliverables, numeric scoring, and written feedback.
- **AI Quiz Generator (Modules / Entire Class / PDF Upload, 1–30 Items) & Attempt Monitoring:** Generate Multiple Choice, True/False, and Identification quizzes from selected course modules, an entire course, or an uploaded PDF using sequential multi-batch 1.5B generation with automatic deduplication & page citations, plus transparent tab/focus monitoring logs.
- **Configurable Weighted Gradebook:** Custom category weights totaling 100%, manual score overrides, automatic weighted final grades, and immutable grade change history.
- **Real-Time Messenger Chat & Roster Integration:** Facebook Messenger-style real-time direct chat with enrolled students (SSE push, typing indicators, "Seen" receipts, live online presence, file/image attachments) plus direct Message buttons in the Student Roster.

### 3. Student Scholar Portal
- **My Courses & Class Code Join:** Join classes via instructor class codes, step through interactive lessons, and track live completion progress.
- **Learning Materials Library with Inline PDF & `.pptx` Viewer:** Browse Course → Module → Lesson folders and preview PDFs, images, and PowerPoint slide decks (16:9 stage, thumbnails, keyboard nav, speaker notes, fullscreen) directly in the browser.
- **Modal Pop-Up Quiz Runner:** Distraction-free modal quiz pop-up with progress bar, question navigator map, flag-for-review, tabular timer, fair refresh/network recovery, and scorecard breakdown.
- **Real Achievements, Auto Certificate Pop-Up & Social Sharing:** Automatic DB-backed milestone tracking (enrollments, lessons, 50%/100% course completion, assignments, 90%+ honors, passed & 100% quizzes) triggering a verified **Certificate of Achievement** pop-up with unique `LS-YYYY-XXXXXXXX` verification codes, high-res PNG (`1600×1130`) download, Print/PDF, and one-click sharing to **Facebook**, **LinkedIn** (Post + Add to Profile Certifications), **X**, and **Instagram**.
- **Real-Time Messenger Chat with Instructors:** Instant direct messaging with course instructors in a Facebook Messenger-style 3-pane interface with live online dots, typing bubbles, Seen receipts, emoji picker, and attachments.
- **Live Academic Calendar, Notifications, Grades & Profile:** Interactive calendar synced to real due dates/quizzes, live topbar notifications bell + mark-all-read, weighted grade ledger, and real DB-persisted profile & password updates.

> See **[ENHANCEMENTS.md](ENHANCEMENTS.md)** and **[OLLAMA_OPTIMIZATION.md](OLLAMA_OPTIMIZATION.md)** for full architectural and benchmark details.

---

## 🖥 VirtualBox / Ubuntu VM Remote MariaDB Setup

If you host MariaDB inside an **Ubuntu Virtual Machine (VirtualBox)** while running LearnSpace on Windows/WSL:

1. **VirtualBox Network:** Set Adapter 1 to **Bridged Adapter** (or NAT with Port Forwarding `127.0.0.1:3306 → 3306`).
2. **Install MariaDB inside the VM:**
   ```bash
   sudo apt update && sudo apt install -y mariadb-server
   sudo systemctl enable --now mariadb
   ```
3. **Bind to all interfaces:** Edit `/etc/mysql/mariadb.conf.d/50-server.cnf`, set `bind-address = 0.0.0.0`, then run `sudo systemctl restart mariadb`.
4. **Create remote DB user:**
   ```sql
   CREATE DATABASE IF NOT EXISTS app_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   CREATE USER 'learnspace_user'@'%' IDENTIFIED BY 'your_secure_password';
   GRANT ALL PRIVILEGES ON app_db.* TO 'learnspace_user'@'%';
   FLUSH PRIVILEGES;
   ```
5. **Allow port 3306 in UFW:** `sudo ufw allow 3306/tcp && sudo ufw reload`.
6. **Point `server/.env` to the VM IP** (`hostname -I`) and run `npm run init-db`.

---

## 🧪 Automated Verification & Benchmark Suites

Ensure `npm run dev` (or `npm run server`) and MariaDB/Ollama are running, then execute any suite:

```bash
# 1. Core Full-Stack LMS Workflow Suite (50 checks)
node server/scripts/verify-system.js

# 2. Authentication, JWT & RBAC Security Suite (37 checks)
node server/scripts/verify-auth.js

# 3. LMS v2 Features & Local Ollama Pipeline Suite (65 checks)
node server/scripts/verify-lms-v2.js

# 4. LMS v3 Suite: Inline PPTX Parser, 10-Item AI Quiz, Real Achievements/Certs, Live SSE Messenger & Profile (32 checks)
node server/scripts/verify-lms-v3.js

# 5. Local Ollama 1.5B Pipeline Before/After Benchmark
node server/scripts/benchmark-ollama-pipeline.js

# 6. Production Frontend Build Check
npm run build
```

---

## 📂 Project Architecture & Agent Skills

```text
OS-LEARNSPACE/
├── .agents/skills/                # 15 verified engineering, AI, PDF, PPTX & SSE skills
├── server/
│   ├── db.js                      # MariaDB connection pool
│   ├── index.js                   # Express API entry point
│   ├── .env.example               # Safe environment configuration template
│   ├── scripts/
│   │   ├── init-db.js             # Full schema bootstrap + seed + v2 & v3 migrations
│   │   ├── migrate-lms-v2.js      # Idempotent LMS v2 migration
│   │   ├── migrate-lms-v3.js      # Idempotent LMS v3 migration (certs & messaging)
│   │   ├── verify-system.js       # 50-check core LMS verification
│   │   ├── verify-auth.js         # 37-check auth & RBAC verification
│   │   ├── verify-lms-v2.js       # 65-check LMS v2 + AI verification
│   │   ├── verify-lms-v3.js       # 32-check LMS v3 + SSE Messenger + PPTX verification
│   │   └── benchmark-ollama-pipeline.js
│   └── src/
│       ├── middleware/            # auth.js (JWT/RBAC), accessControl.js (ownership/enrollment)
│       ├── services/
│       │   ├── ollamaService.js   # Local 1.5B streaming JSON, multi-batch quiz & lesson AI
│       │   ├── pdfExtractor.js    # Poppler layout + table + Tesseract OCR + chunking
│       │   ├── retrievalEngine.js # BM25/trigram hybrid search, batching & grounding verifier
│       │   ├── pptxGenerator.js   # 16:9 PowerPoint (.pptx) builder via PptxGenJS
│       │   ├── pptxParser.js      # OOXML .pptx slide & speaker-notes parser via JSZip
│       │   ├── achievementEngine.js # Progress evaluator & certificate code generator
│       │   ├── realtimeBroker.js  # Native SSE broker with Last-Event-ID replay & presence
│       │   └── fileStorage.js     # Magic-byte validated Multer storage
│       └── routes/                # auth, courses, lessons, materials, assignments, quizzes,
│                                  # gradebook, classCodes, ai, files, achievements, messages,
│                                  # notifications, announcements, discussions, reports, users, etc.
├── src/
│   ├── components/
│   │   ├── common/                # PdfPreviewModal (PDF+PPTX+Img), CertificateModal, GlobalSearchModal, etc.
│   │   ├── dashboard/             # TeacherDashboard, StudentDashboard
│   │   └── layout/AppShell.jsx    # Live notifications, badges, Messenger unread counter
│   ├── context/
│   │   ├── AuthContext.jsx        # JWT auth + profile refresh
│   │   └── RealtimeContext.jsx    # Persistent SSE stream, presence & auto certificate queue
│   └── pages/
│       ├── admin/                 # 11 Administrator pages
│       ├── teacher/               # 13 Faculty pages
│       ├── student/               # 12 Student pages
│       └── shared/MessagesPage.jsx # Real-time Facebook Messenger-style 3-pane chat
├── ENHANCEMENTS.md                # Detailed LMS enhancement notes
├── OLLAMA_OPTIMIZATION.md         # Local 1.5B Ollama pipeline architecture & benchmarks
├── package.json
└── README.md
```

---

## 🔒 Security & Access Control

- **Password Security:** All passwords hashed with `bcryptjs` (10 salt rounds); self-service password change verifies the existing hash.
- **JWT & RBAC:** Every protected route validates JWT signatures (`authenticateToken` / `requireRole`) and enforces course ownership, enrollment membership, and private conversation participant isolation.
- **File Upload Hardening:** Dangerous extensions blocked, magic bytes verified (`%PDF-`, `PK`, PNG/JPEG/WebP/GIF headers), and safe path containment enforced.
- **Audit Trail:** Logins, logouts, profile updates, password changes, class-code joins, quiz focus events, and grade edits are permanently recorded in MariaDB.

---

## 📄 License

This project is licensed under the MIT License — see the [LICENSE](LICENSE) file for details.
