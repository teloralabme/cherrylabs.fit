# Cherry Labs – Energy Drink Storefront

A small, self-hosted web shop for energy drinks with **cash-on-delivery (POD/COD)** checkout, an **admin panel**, and order emails through **Amazon SES**.

- **Stack:** Node.js 22+ · Express 5 · SQLite (single file, no DB server) · EJS server-rendered pages
- **Hosting:** one DigitalOcean droplet behind Nginx + Let's Encrypt HTTPS, run by systemd
- **No client-side framework, no build step.** One command deploys from your computer: `bash deploy.sh`

## Features

**Storefront**
- Product grid and product pages (image *or* auto-generated coloured can if no image)
- Session cart, quantity limits, live stock checks
- Checkout with delivery details, cash-on-delivery as the only payment method
- Configurable delivery fee, free-delivery threshold and minimum order
- Order confirmation email to the customer
- Anti-abuse: CSRF tokens, honeypot field, rate-limited checkout; stock is reserved atomically so you never oversell

**Admin panel** (`/admin`)
- Dashboard: new orders, orders to ship, cash out with couriers, cash collected in the last 30 days, low stock
- Orders: filter by status, search, order detail, packing-slip printing, internal notes, CSV export
- Order workflow `New → Confirmed → Shipped → Delivered (paid)`, plus `Cancelled` / `Returned` (both put stock back automatically)
- Optional customer email on Confirmed / Shipped / Cancelled
- Products: create / edit / hide / delete, image upload, quick stock edit
- Settings: currency, fees, announcement bar, contact info, new-order notification email, "send test email" button
- Multiple admin accounts, password change

## Project layout

```
src/
  server.js        app setup (security headers, sessions, routes)
  config.js        reads .env
  db.js            SQLite schema + settings
  cart.js          cart pricing (prices always come from the DB)
  mailer.js        Amazon SES via SMTP (nodemailer)
  routes/shop.js   storefront + checkout
  routes/admin.js  admin panel
views/             EJS templates (shop, admin, emails)
public/            CSS, JS, favicon
scripts/           create-admin, seed, backup
deploy.sh          one-command setup & deploy to the droplet (run on your computer)
deploy/            systemd unit, nginx config, server-side helper scripts, SES email-forwarding Lambda
docs/              how-to guides (start here ↓)
data/              (created at runtime, git-ignored) store.db + uploaded images
```

## Guides

| # | Guide | What's inside |
|---|-------|---------------|
| 1 | [docs/01-local-development.md](docs/01-local-development.md) | Run the shop on your computer, sample data, customising |
| 2 | [docs/02-deploy-digitalocean.md](docs/02-deploy-digitalocean.md) | `deploy.sh` (automatic), or the same steps by hand: droplet, domain, Nginx, HTTPS, backups |
| 3 | [docs/03-amazon-ses.md](docs/03-amazon-ses.md) | Sending order emails with SES + forwarding incoming mail (orders@yourdomain → Gmail) |
| 4 | [docs/04-admin-guide.md](docs/04-admin-guide.md) | Day-to-day: handling COD orders, products, settings, restoring backups |

## Quick start (local)

```bash
npm install
npm run seed                                   # optional sample products
npm run create-admin -- you@example.com "a-long-password"
npm run dev                                    # http://127.0.0.1:3000  ·  admin: /admin
```

## Deploy (from your computer)

```bash
cp deploy.env.example deploy.env      # set SERVER (droplet IP) and DOMAIN
bash deploy.sh setup                  # first time, on a fresh Ubuntu 24.04 droplet
bash deploy.sh                        # every update after that
```

Other commands: `bash deploy.sh help`
