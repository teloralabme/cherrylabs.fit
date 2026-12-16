// Usage: npm run create-admin -- you@example.com "a-long-password"
//    or: ADMIN_EMAIL=... ADMIN_PASSWORD=... node scripts/create-admin.js   (keeps the password out of `ps`)
// If the admin exists, its password is reset.
const bcrypt = require('bcryptjs');
const { db } = require('../src/db');

const email = process.argv[2] || process.env.ADMIN_EMAIL;
const password = process.argv[3] || process.env.ADMIN_PASSWORD;
if (!email || !password) {
  console.error('Usage: npm run create-admin -- <email> <password>');
  process.exit(1);
}
if (password.length < 10) {
  console.error('Password must be at least 10 characters.');
  process.exit(1);
}
const hash = bcrypt.hashSync(password, 12);
const existing = db.prepare('SELECT id FROM admins WHERE email = ?').get(email);
if (existing) {
  db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?').run(hash, existing.id);
  console.log(`Password reset for ${email}.`);
} else {
  db.prepare('INSERT INTO admins (email, password_hash) VALUES (?, ?)').run(email.toLowerCase(), hash);
  console.log(`Admin ${email} created. Log in at /admin`);
}
