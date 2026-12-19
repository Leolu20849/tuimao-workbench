import { initDatabase } from './db/database.js';
import { createApp } from './app.js';
import { startReminderScheduler } from './services/notifier.js';
import { startBackupScheduler } from './services/backup.js';
import { startTaskEngineScheduler } from './services/taskEngine.js';

initDatabase();

const PORT = Number(process.env.PORT) || 3888;
const app = createApp(PORT);

app.listen(PORT, '127.0.0.1', () => {
  console.log(`\n🚀 腿毛工作台后端服务已启动：http://127.0.0.1:${PORT}`);
  startBackupScheduler();
  startReminderScheduler();
  startTaskEngineScheduler();
});
