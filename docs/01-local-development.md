# 1 · Local development

Run the store on your own computer to try it out or change things before deploying.

## Requirements

- **Node.js 22 or newer** (24 LTS recommended). Check with `node -v`.
- Git.
- No database server: SQLite is a single file, created automatically.

> `better-sqlite3` ships ready-made binaries for Windows, macOS and Linux. The project's `.npmrc` (`ignore-scripts=true`) stops npm from trying to compile it from source anyway, so no C++ build tools are needed.

## First run

```bash
npm install
npm run seed                                   # adds the 6 Cherry Labs drinks with photos (only if there are no products yet)
npm run create-admin -- you@example.com "a-long-password"
npm run dev
```

- Shop: <http://127.0.0.1:3000>
- Admin: <http://127.0.0.1:3000/admin>

`npm run dev` restarts automatically when you edit a file in `src/`. Template (`views/`) and CSS changes only need a browser refresh.

A `.env` file is **optional** locally. Without one, the defaults are: port 3000, data in `./data`, emails printed to the console instead of sent.

## Configuration (`.env`)

Copy `.env.example` to `.env` and adjust. All variables:

| Variable | Purpose | Default |
|---|---|---|
| `NODE_ENV` | `production` turns on secure cookies, HTTPS upgrade and caching | development |
| `PORT` / `HOST` | Where the app listens. Keep `HOST=127.0.0.1` in production (Nginx sits in front) | `3000` / `127.0.0.1` |
| `BASE_URL` | Public URL, used for links in emails | `http://localhost:3000` |
| `STORE_NAME` | Shown in header, titles, emails | `Cherry Labs` |
| `SESSION_SECRET` | Signs session cookies. **Required in production** | dev value |
| `DATA_DIR` | Folder for `store.db` and `uploads/` | `./data` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | Amazon SES SMTP credentials (see guide 3). Empty host = email disabled | – |
| `MAIL_FROM`, `MAIL_REPLY_TO` | Sender and reply address for customer emails | – |

Store settings such as currency, delivery fee and contact info are **not** in `.env`. You change them in **Admin → Settings**, and they're stored in the database.

## Useful commands

| Command | What it does |
|---|---|
| `npm run dev` | Start with auto-reload |
| `npm start` | Start normally (used in production) |
| `npm run seed` | Add the product range (with photos from `public/img/products/`) to an empty store |
| `npm run create-admin -- <email> <password>` | Create an admin, or **reset the password** of an existing one |
| `npm run backup` | Copy database + images into `./backups/` (keeps the last 14) |

## Starting over

Stop the server and delete the `data/` folder. A fresh empty database is created on the next start. Then run `create-admin` again.

## Customising

| Want to change… | Edit |
|---|---|
| Colours, fonts, layout | `public/css/style.css` (variables at the top: `--brand`, `--brand-2`, `--bg`) |
| Home page texts (hero, perks) | `views/shop/home.ejs` |
| Header / footer / legal line | `views/partials/shop-header.ejs`, `shop-footer.ejs` |
| Checkout fields | `views/shop/checkout.ejs` + `validateCheckout()` in `src/routes/shop.js` |
| Email wording | `views/emails/*.ejs` |
| Order number format (`CL-YYMMDD-XXXXXX`) | `generateOrderNumber()` in `src/helpers.js` |
| Logo | the `.logo` element in the header partials; `public/favicon.svg` |

## Testing emails locally

Leave `SMTP_HOST` empty and every email is logged as a line like this:

```
[mail:disabled] To: jane@example.com | Subject: Order CL-261216-AB12CD received – Cherry Labs
```

To send real emails from your laptop, put your SES SMTP values in `.env` (guide 3). Then use **Admin → Settings → Send test email**.

## Putting the code on GitHub (needed for deployment)

```bash
git add .
git commit -m "Initial storefront"
# create an empty PRIVATE repository on GitHub first, then:
git remote add origin git@github.com:<you>/cherrylabs.git
git push -u origin main
```

`.env`, `data/` and `backups/` are git-ignored. Secrets and customer data never go to GitHub.
