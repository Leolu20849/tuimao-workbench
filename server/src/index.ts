import { db, initDatabase } from './db/database.js';
import { createApp } from './app.js';
import { startReminderScheduler, stopReminderScheduler } from './services/notifier.js';
import { startBackupScheduler, stopBackupScheduler } from './services/backup.js';
import { startTaskEngineScheduler, stopTaskEngineScheduler } from './services/taskEngine.js';
import { resumePendingCaptureJobs } from './services/captureEnricher.js';
import { startDownloadWatcher, stopDownloadWatcher } from './services/downloadWatcher.js';

initDatabase();

const requestedPort = Number(process.env.PORT);
const PORT = Number.isInteger(requestedPort) && requestedPort > 0 && requestedPort < 65536 ? requestedPort : 3888;
const app = createApp(PORT);

const server = app.listen(PORT, '127.0.0.1', () => {
  console.log(`\n🚀 腿毛工作台后端服务已启动：http://127.0.0.1:${PORT}`);
  startBackupScheduler();
  startReminderScheduler();
  startTaskEngineScheduler();
  const resumed = resumePendingCaptureJobs();
  if (resumed > 0) console.log(`♻️ 已恢复 ${resumed} 个后台简历补全任务`);
  startDownloadWatcher();
});

let shuttingDown = false;

function gracefulShutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n🛑 收到 ${signal} 信号，正在优雅关闭腿毛工作台服务...`);

  stopReminderScheduler();
  stopBackupScheduler();
  stopTaskEngineScheduler();
  stopDownloadWatcher();

  const forceTimer = setTimeout(() => {
    console.warn('⚠️ 优雅关闭超时，执行 WAL 写入后强制退出');
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      db.close();
    } catch {}
    process.exit(1);
  }, 5000);
  forceTimer.unref();

  server.close(() => {
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      db.close();
      console.log('✅ HTTP 服务与 SQLite WAL 已安全关闭');
    } catch (err: any) {
      console.error('关闭 SQLite 异常：', err?.message || err);
    } finally {
      clearTimeout(forceTimer);
      process.exit(0);
    }
  });
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
