import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { initDatabase, ROOT_DIR, UPLOADS_DIR } from './db/database.js';
import { dashboardRouter } from './routes/dashboard.js';
import { demandsRouter } from './routes/demands.js';
import { candidatesRouter } from './routes/candidates.js';
import { matchingRouter } from './routes/matching.js';
import { settingsRouter } from './routes/settings.js';
import { startReminderScheduler } from './services/notifier.js';

initDatabase();

const app = express();
const PORT = Number(process.env.PORT) || 3888;

app.use(cors());
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

// Static uploaded files
app.use('/uploads', express.static(UPLOADS_DIR));

// API routes
app.use('/api/dashboard', dashboardRouter);
app.use('/api/demands', demandsRouter);
app.use('/api/candidates', candidatesRouter);
app.use('/api/matching', matchingRouter);
app.use('/api/settings', settingsRouter);

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// Serve built frontend in production
const clientDist = path.join(ROOT_DIR, 'client', 'dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

app.listen(PORT, '127.0.0.1', () => {
  console.log(`\n🚀 腿毛工作台后端服务已启动：http://127.0.0.1:${PORT}`);
  startReminderScheduler();
});
