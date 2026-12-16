const nodemailer = require('nodemailer');
const ejs = require('ejs');
const path = require('path');
const config = require('./config');

let transport = null;
if (config.smtp.host) {
  transport = nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.port === 465 || config.smtp.port === 2465, // 587/2587 use STARTTLS
    requireTLS: true,
    auth: { user: config.smtp.user, pass: config.smtp.pass },
  });
}

const viewsDir = path.join(config.root, 'views', 'emails');

async function render(template, data) {
  return ejs.renderFile(path.join(viewsDir, `${template}.ejs`), {
    ...data,
    storeName: config.storeName,
    baseUrl: config.baseUrl,
  });
}

/**
 * Send an email. Never throws: an email failure must not break checkout.
 */
async function sendMail({ to, subject, template, data, replyTo }) {
  if (!to) return;
  try {
    const html = await render(template, data);
    if (!transport) {
      console.log(`[mail:disabled] To: ${to} | Subject: ${subject}`);
      return;
    }
    await transport.sendMail({
      from: config.mailFrom,
      to,
      subject,
      html,
      replyTo: replyTo || config.mailReplyTo || undefined,
    });
    console.log(`[mail] sent "${subject}" to ${to}`);
  } catch (err) {
    console.error(`[mail] failed to send "${subject}" to ${to}:`, err.message);
  }
}

async function verifyTransport() {
  if (!transport) return { ok: false, message: 'SMTP is not configured (SMTP_HOST empty).' };
  try {
    await transport.verify();
    return { ok: true, message: 'SMTP connection OK.' };
  } catch (err) {
    return { ok: false, message: err.message };
  }
}

module.exports = { sendMail, verifyTransport, isEnabled: () => Boolean(transport) };
