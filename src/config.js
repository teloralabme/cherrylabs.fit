const path = require('path');
const fs = require('fs');

const root = path.resolve(__dirname, '..');
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const env = process.env;
const isProd = env.NODE_ENV === 'production';

const dataDir = path.resolve(root, env.DATA_DIR || './data');
const uploadsDir = path.join(dataDir, 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

if (isProd && (!env.SESSION_SECRET || env.SESSION_SECRET === 'change-me')) {
  console.error('FATAL: set SESSION_SECRET in .env before running in production.');
  process.exit(1);
}

module.exports = {
  root,
  isProd,
  port: Number(env.PORT) || 3000,
  // 127.0.0.1 = only reachable through Nginx on the same machine (recommended)
  host: env.HOST || '127.0.0.1',
  baseUrl: (env.BASE_URL || `http://localhost:${Number(env.PORT) || 3000}`).replace(/\/$/, ''),
  storeName: env.STORE_NAME || 'Cherry Labs',
  sessionSecret: env.SESSION_SECRET || 'dev-only-secret',
  dataDir,
  uploadsDir,
  dbFile: path.join(dataDir, 'store.db'),
  smtp: {
    host: env.SMTP_HOST || '',
    port: Number(env.SMTP_PORT) || 2587,
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
  },
  mailFrom: env.MAIL_FROM || 'Store <no-reply@example.com>',
  mailReplyTo: env.MAIL_REPLY_TO || '',
};
