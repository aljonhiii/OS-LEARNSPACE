import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { pool, testConnection } from './db.js';
import { getOllamaStatus } from './src/services/ollamaService.js';

import authRouter from './src/routes/auth.js';
import dashboardRouter from './src/routes/dashboard.js';
import coursesRouter from './src/routes/courses.js';
import categoriesRouter from './src/routes/categories.js';
import enrollmentsRouter from './src/routes/enrollments.js';
import lessonsRouter from './src/routes/lessons.js';
import materialsRouter from './src/routes/materials.js';
import assignmentsRouter from './src/routes/assignments.js';
import quizzesRouter from './src/routes/quizzes.js';
import gradebookRouter from './src/routes/gradebook.js';
import discussionsRouter from './src/routes/discussions.js';
import reportsRouter from './src/routes/reports.js';
import usersRouter from './src/routes/users.js';
import announcementsRouter from './src/routes/announcements.js';
import notificationsRouter from './src/routes/notifications.js';
import settingsRouter from './src/routes/settings.js';
import auditLogsRouter from './src/routes/auditLogs.js';
import filesRouter from './src/routes/files.js';
import aiRouter from './src/routes/ai.js';
import classCodesRouter from './src/routes/classCodes.js';
import achievementsRouter from './src/routes/achievements.js';
import messagesRouter from './src/routes/messages.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json({ limit: '10mb' }));

// API Routes
app.use('/api/auth', authRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/courses', coursesRouter);
app.use('/api/categories', categoriesRouter);
app.use('/api/enrollments', enrollmentsRouter);
app.use('/api/lessons', lessonsRouter);
app.use('/api/materials', materialsRouter);
app.use('/api/assignments', assignmentsRouter);
app.use('/api/quizzes', quizzesRouter);
app.use('/api/gradebook', gradebookRouter);
app.use('/api/discussions', discussionsRouter);
app.use('/api/reports', reportsRouter);
app.use('/api/users', usersRouter);
app.use('/api/announcements', announcementsRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/audit-logs', auditLogsRouter);
app.use('/api/files', filesRouter);
app.use('/api/ai', aiRouter);
app.use('/api/class-codes', classCodesRouter);
app.use('/api/achievements', achievementsRouter);
app.use('/api/messages', messagesRouter);

// Health check
app.get('/api/health', async (_req, res) => {
  try {
    const [rows] = await pool.query('SELECT VERSION() as version, NOW() as currentTime');
    const ollama = await getOllamaStatus();
    res.json({
      status: 'online',
      message: 'LearnSpace Express API connected to MariaDB!',
      dbVersion: rows[0].version,
      serverTime: rows[0].currentTime,
      ollama: {
        available: ollama.available,
        defaultModel: ollama.defaultModel,
        modelCount: ollama.models?.length || 0
      }
    });
  } catch (error) {
    res.status(500).json({ status: 'error', error: error.message });
  }
});

// Centralized error handler (including multer upload errors)
app.use((err, _req, res, _next) => {
  console.error('Unhandled API error:', err);
  res.status(err.status || 400).json({ error: err.message || 'Internal server error' });
});

app.listen(PORT, async () => {
  console.log(`🚀 LearnSpace API running on http://localhost:${PORT}`);
  await testConnection();
});
