import cron from 'node-cron';
import mongoose from 'mongoose';
import { app } from './app.js';
import { config, validateConfig, validateLiveCredentials } from './config.js';
import { BotConfig, getBotConfig } from './models/BotConfig.js';
import { DailySnapshot } from './models/DailySnapshot.js';
import { Order } from './models/Order.js';
import { SkipLog } from './models/SkipLog.js';
import { startAnalysisLoop, stopAnalysisLoop } from './services/analysisLoop.js';
import {
  reconcileOpenPositionCount,
  takeDailySnapshot,
} from './services/paperEngine.js';
import { executionRouter } from './services/executionRouter.js';

mongoose.set('bufferCommands', false);
mongoose.set('strictQuery', true);

validateConfig();

const server = app.listen(config.port, () => {
  console.log(`[server] money API listening on port ${config.port}`);
});

let snapshotJob;
let shuttingDown = false;

async function initialize() {
  await mongoose.connect(config.mongoUri, {
    serverSelectionTimeoutMS: 10000,
    maxPoolSize: 5,
    minPoolSize: 0,
    maxIdleTimeMS: 30000,
    autoIndex: false,
  });
  await Promise.all([
    Order.createIndexes(),
    DailySnapshot.createIndexes(),
    SkipLog.createIndexes(),
    BotConfig.createIndexes(),
  ]);
  const botConfig = await getBotConfig();
  if (botConfig.mode === 'live') validateLiveCredentials();
  config.tradingMode = botConfig.mode;
  executionRouter.setTradingMode(botConfig.mode);
  if (botConfig.mode === 'live') {
    void executionRouter.refreshLiveBalance().catch((error) => {
      console.error('[server] Unable to refresh live USD buying power:', error);
    });
  }
  await reconcileOpenPositionCount();
  startAnalysisLoop();

  snapshotJob = cron.schedule(
    '0 22 * * *',
    async () => {
      try {
        const snapshot = await takeDailySnapshot();
        console.log(`[snapshot] Saved ${snapshot.dateKey} 10 PM IST balance`);
      } catch (error) {
        console.error('[snapshot] Scheduled snapshot failed:', error);
      }
    },
    { timezone: 'Asia/Kolkata', noOverlap: true },
  );
  console.log(`[server] MongoDB connected; ${config.tradingMode} analysis loop started`);
}

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[server] Received ${signal}; shutting down`);
  stopAnalysisLoop();
  snapshotJob?.stop();
  server.close(async () => {
    await mongoose.disconnect();
    process.exitCode = 0;
  });
  setTimeout(() => {
    console.error('[server] Graceful shutdown timed out');
    process.exitCode = 1;
  }, 10000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

initialize().catch((error) => {
  console.error('[server] Startup failed:', error);
  server.close(() => {
    process.exitCode = 1;
  });
});
