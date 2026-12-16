// Creates a consistent copy of the database + uploaded images in ./backups (keeps last 14).
// Usage: npm run backup      (schedule with cron, see docs/02-deploy-digitalocean.md)
const fs = require('fs');
const path = require('path');
const config = require('../src/config');
const { db } = require('../src/db');

const dir = path.resolve(config.root, process.env.BACKUP_DIR || 'backups');
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const target = path.join(dir, `store-${stamp}.db`);

db.backup(target)
  .then(() => {
    const uploadsTarget = path.join(dir, 'uploads');
    fs.cpSync(config.uploadsDir, uploadsTarget, { recursive: true });
    const old = fs.readdirSync(dir).filter((f) => /^store-.*\.db$/.test(f)).sort().slice(0, -14);
    old.forEach((f) => fs.unlinkSync(path.join(dir, f)));
    console.log(`Backup written: ${target}`);
  })
  .catch((err) => {
    console.error('Backup failed:', err);
    process.exit(1);
  });
