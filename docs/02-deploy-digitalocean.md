# 2 · Deploy to a DigitalOcean droplet

End result: `https://cherrylabs.fit` served by Nginx with a free Let's Encrypt certificate. Nginx proxies to the Node app on `127.0.0.1:3000`, systemd keeps the app running, and backups run every night.

## The quick way: `deploy.sh`

`deploy.sh` runs on **your computer** (Git Bash on Windows, or Terminal on macOS/Linux) and does everything in this guide over SSH. You need no GitHub and no manual server work.

1. Do **step 1** (create the droplet with your SSH key) and **step 2** (DNS A records) below.
2. Configure the script:

   ```bash
   cp deploy.env.example deploy.env
   ```

   Set at least `SERVER` (the droplet IP) and `DOMAIN`. `LETSENCRYPT_EMAIL` is recommended. `deploy.env` is git-ignored.
3. Set up the droplet. It takes about 5 minutes and asks for your admin email and password at the end:

   ```bash
   bash deploy.sh setup
   ```

   This covers steps 3–11 below: updates, Node.js, firewall, swap, the `deploy` user, the app, `.env` with a random secret, the systemd service, Nginx and HTTPS. It finishes by switching SSH to key-only logins, after first checking that your key works. Re-running is safe; data and `.env` are never overwritten.
   If DNS isn't pointing to the droplet yet, setup finishes without HTTPS. Run `bash deploy.sh ssl` once the domain resolves.
4. After every code change:

   ```bash
   bash deploy.sh
   ```

   This uploads the files (everything except git-ignored ones such as `.env`, `data/` and `node_modules/`), backs up the database, installs dependencies, restarts and health-checks. Your local `data/` test shop is never uploaded.

| Command | Does |
|---|---|
| `bash deploy.sh` | Deploy current code |
| `bash deploy.sh setup` | First-time server setup (safe to repeat) |
| `bash deploy.sh ssl` | Get the HTTPS certificate (after DNS works) |
| `bash deploy.sh admin` | Create an admin or reset a password |
| `bash deploy.sh env` | Edit the server's `.env` (e.g. SES SMTP credentials from guide 3) and restart |
| `bash deploy.sh status` | Service, health, disk, memory, latest backup |
| `bash deploy.sh logs` | Live logs (Ctrl+C to stop) |
| `bash deploy.sh backup` | Back up on the server and download all backups to `backups/server/` |
| `bash deploy.sh ssh` | Shell on the server in the app folder |

The script still needs the nightly backup **cron job** from step 11 (run `bash deploy.sh ssh`, then `crontab -e`). Everything else is automatic.

The rest of this guide is the **manual way**, the same steps by hand. It's useful for understanding what the script does or for troubleshooting.

---

Replace `cherrylabs.fit` with your domain everywhere below. Commands with `$` run **on your computer**. Commands with `#` or `deploy$` run **on the droplet**.

---

## 1. Create the droplet

In the DigitalOcean control panel: **Create → Droplets**

- **Image:** Ubuntu 24.04 (LTS) x64
- **Size:** Basic, Regular, **1 GB RAM / 1 vCPU** (≈ $6/mo) is plenty to start. Upgrade later in one click.
- **Region:** closest to your customers
- **Authentication:** **SSH key** (recommended). If you don't have one: `$ ssh-keygen -t ed25519`, then paste the contents of `~/.ssh/id_ed25519.pub`.
- **Backups:** enable weekly/daily droplet backups (small extra cost, easiest disaster recovery)
- Hostname: e.g. `cherrylabs-shop`

Write down the droplet's **IPv4 address**.

## 2. Point your domain at the droplet

At your domain registrar, or in DigitalOcean **Networking → Domains** if you moved your nameservers there, create:

| Type | Name | Value |
|---|---|---|
| A | `@` | `<droplet IP>` |
| A | `www` | `<droplet IP>` |

DNS can take from a few minutes up to a few hours. Check with `$ nslookup cherrylabs.fit`.

> Leave the domain's **MX / TXT records** for the email guide (3). Don't delete existing ones you rely on.

## 3. First login and a non-root user

```bash
$ ssh root@<droplet IP>

# adduser deploy                      # choose a strong password (used for sudo)
# usermod -aG sudo deploy
# rsync --archive --chown=deploy:deploy ~/.ssh /home/deploy   # copy your SSH key to the new user
```

Open a **second terminal** and confirm you can log in as `deploy` *before* locking root out:

```bash
$ ssh deploy@<droplet IP>
```

Then disable root and password logins:

```bash
deploy$ sudo nano /etc/ssh/sshd_config.d/99-hardening.conf
```

```
PermitRootLogin no
PasswordAuthentication no
```

```bash
deploy$ sudo systemctl restart ssh
```

## 4. Firewall, updates, swap

```bash
deploy$ sudo apt update && sudo apt -y upgrade
deploy$ sudo apt -y install nginx git sqlite3 build-essential python3 unattended-upgrades
deploy$ sudo dpkg-reconfigure -plow unattended-upgrades       # automatic security updates → Yes

deploy$ sudo ufw allow OpenSSH
deploy$ sudo ufw allow 'Nginx Full'
deploy$ sudo ufw enable
```

Add a 1 GB swap file. It protects small droplets from running out of memory during `npm ci`:

```bash
deploy$ sudo fallocate -l 1G /swapfile && sudo chmod 600 /swapfile
deploy$ sudo mkswap /swapfile && sudo swapon /swapfile
deploy$ echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 5. Install Node.js (LTS)

```bash
deploy$ curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
deploy$ sudo apt -y install nodejs
deploy$ node -v            # v24.x
```

## 6. Get the code onto the server

```bash
deploy$ sudo mkdir -p /var/www/cherrylabs && sudo chown deploy:deploy /var/www/cherrylabs
```

**Option A, GitHub (recommended, makes updates one command):**

```bash
deploy$ ssh-keygen -t ed25519 -C "droplet"         # press Enter for all prompts
deploy$ cat ~/.ssh/id_ed25519.pub
```

On GitHub, open your repo, then **Settings → Deploy keys → Add deploy key**, paste the key and leave it read-only. Then:

```bash
deploy$ git clone git@github.com:<you>/cherrylabs.git /var/www/cherrylabs
```

**Option B, copy from your computer** (no GitHub):

```bash
$ rsync -av --exclude node_modules --exclude data --exclude .env --exclude .git ./ deploy@<droplet IP>:/var/www/cherrylabs/
```

Then install the dependencies:

```bash
deploy$ cd /var/www/cherrylabs
deploy$ npm ci --omit=dev
```

## 7. Configure `.env`

```bash
deploy$ cp .env.example .env
deploy$ node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"   # copy the output
deploy$ nano .env
deploy$ chmod 600 .env
```

Minimum to set:

```
NODE_ENV=production
PORT=3000
BASE_URL=https://cherrylabs.fit
STORE_NAME=Cherry Labs
SESSION_SECRET=<the long random string>
```

Leave the SMTP lines empty for now. The shop works without email, and guide 3 fills them in.

Create your admin account (and optionally sample products):

```bash
deploy$ npm run create-admin -- you@example.com "a-long-unique-password"
deploy$ npm run seed        # the 6 drinks with photos (set real prices/stock in the admin)
```

## 8. Run it as a service (systemd)

```bash
deploy$ sudo cp deploy/cherrylabs.service /etc/systemd/system/cherrylabs.service
deploy$ sudo systemctl daemon-reload
deploy$ sudo systemctl enable --now cherrylabs
deploy$ sudo systemctl status cherrylabs          # should say "active (running)"
deploy$ curl http://127.0.0.1:3000/healthz         # → ok
```

The service file assumes user `deploy` and path `/var/www/cherrylabs`. Edit it if yours differ.

Let the deploy user restart the service without a password prompt (used by `update.sh`):

```bash
deploy$ echo 'deploy ALL=NOPASSWD: /usr/bin/systemctl restart cherrylabs' | sudo tee /etc/sudoers.d/cherrylabs
```

## 9. Nginx reverse proxy

```bash
deploy$ sudo cp deploy/nginx.conf /etc/nginx/sites-available/cherrylabs
deploy$ sudo nano /etc/nginx/sites-available/cherrylabs     # set your domain in server_name
deploy$ sudo ln -s /etc/nginx/sites-available/cherrylabs /etc/nginx/sites-enabled/
deploy$ sudo rm -f /etc/nginx/sites-enabled/default
deploy$ sudo nginx -t && sudo systemctl reload nginx
```

`http://cherrylabs.fit` should now show the shop. Admin login won't work over plain HTTP in production, because cookies are HTTPS-only. Next step fixes that.

## 10. HTTPS with Let's Encrypt

DNS from step 2 must already point to the droplet.

```bash
deploy$ sudo apt -y install certbot python3-certbot-nginx
deploy$ sudo certbot --nginx -d cherrylabs.fit -d www.cherrylabs.fit
```

Choose to **redirect HTTP to HTTPS**. Certificates renew automatically. Check with `sudo certbot renew --dry-run`.

Open `https://cherrylabs.fit/admin`, log in, and go through **Settings** (guide 4).

## 11. Backups

The whole shop state is `data/store.db` + `data/uploads/`. `npm run backup` makes a safe copy (works while the shop is running) in `/var/www/cherrylabs/backups/` and keeps the last 14.

Schedule it nightly:

```bash
deploy$ crontab -e
```

```
30 3 * * * cd /var/www/cherrylabs && /usr/bin/npm run -s backup >> /var/www/cherrylabs/backups/backup.log 2>&1
```

Backups on the same server don't help if the server dies. Also:

- keep **DigitalOcean droplet backups** enabled (step 1), and/or
- pull a copy to your computer now and then:
  `$ scp -r deploy@<droplet IP>:/var/www/cherrylabs/backups ./cherrylabs-backups`

How to restore: guide 4.

## 12. Deploying updates

After pushing changes to GitHub:

```bash
$ ssh deploy@<droplet IP>
deploy$ cd /var/www/cherrylabs && bash deploy/update.sh
```

The script backs up, runs `git pull`, installs dependencies, restarts and health-checks. Database tables are created and updated automatically on start.

With Option B (no GitHub), re-run the `rsync` from step 6, then `npm ci --omit=dev && sudo systemctl restart cherrylabs`.

---

## Troubleshooting

| Symptom | Check |
|---|---|
| **502 Bad Gateway** | App not running: `sudo systemctl status cherrylabs`, `sudo journalctl -u cherrylabs -n 50` |
| Service exits with `FATAL: set SESSION_SECRET` | Set `SESSION_SECRET` in `.env` |
| Admin login "does nothing" / bounces back | You're on `http://`. Use `https://` (secure cookies in production) |
| "Session expired" on forms | Normal after a very long idle time. Reload the page. If constant, check that Nginx sends `X-Forwarded-Proto` (it's in the provided config) |
| Image upload fails with 413 | `client_max_body_size` missing in Nginx config |
| `npm ci` killed / out of memory | Add the swap file (step 4) |
| Emails not arriving | Guide 3 → *Troubleshooting* |
| Live logs | `sudo journalctl -u cherrylabs -f` |

Useful commands: `sudo systemctl restart cherrylabs` · `sudo systemctl reload nginx` · `sudo tail -f /var/log/nginx/error.log` · `df -h` (disk) · `free -h` (memory)
