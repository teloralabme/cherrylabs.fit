const path = require('path');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const SqliteStore = require('better-sqlite3-session-store')(session);

const config = require('./config');
const { db } = require('./db');
const { csrfProtection, locals } = require('./middleware');

const app = express();

app.set('view engine', 'ejs');
app.set('views', path.join(config.root, 'views'));
app.set('trust proxy', 1); // behind Nginx
app.disable('x-powered-by');

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        styleSrc: ["'self'"],
        styleSrcAttr: ["'unsafe-inline'"], // per-product accent colours via style="--c: #hex"
        scriptSrc: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: config.isProd ? [] : null,
      },
    },
  })
);

app.use('/static', express.static(path.join(config.root, 'public'), { maxAge: config.isProd ? '7d' : 0 }));
app.use('/uploads', express.static(config.uploadsDir, { maxAge: config.isProd ? '30d' : 0 }));

app.use(express.urlencoded({ extended: false, limit: '100kb' }));

app.use(
  session({
    name: 'sid',
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    store: new SqliteStore({ client: db, expired: { clear: true, intervalMs: 15 * 60 * 1000 } }),
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.isProd,
      maxAge: 14 * 24 * 60 * 60 * 1000,
    },
  })
);

app.use(locals);
app.use(csrfProtection);

app.get('/healthz', (req, res) => res.type('text').send('ok'));
app.use('/admin', require('./routes/admin'));
app.use('/', require('./routes/shop'));

app.use((req, res) => {
  res.status(404).render('shop/error', { title: 'Not found', message: 'This page does not exist.' });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.expose || err.code === 'LIMIT_FILE_SIZE') console.warn(`[warn] ${req.method} ${req.originalUrl}: ${err.message}`);
  else console.error(err);
  const message =
    err.code === 'LIMIT_FILE_SIZE' ? 'The image is too large (max 5 MB).' : err.expose ? err.message : 'Something went wrong. Please try again.';
  res.status(err.status || 500).render('shop/error', { title: 'Error', message });
});

app.listen(config.port, config.host, () => {
  console.log(`${config.storeName} running on http://${config.host}:${config.port} (${config.isProd ? 'production' : 'development'})`);
});
