# 4 · Admin guide: running the shop

Admin panel: `https://cherrylabs.fit/admin`

## First-time setup checklist

1. **Settings**
   - Currency symbol and position (`9.99 €` or `€9.99`)
   - **Delivery fee**, **free delivery from** amount (0 = never free), **minimum order** (0 = none)
   - **Delivery info**, the text shown on product pages, checkout and footer (e.g. "Delivery in 1–3 business days")
   - **Announcement bar** at the top of the shop (leave empty to hide)
   - **New-order notification email**, so you get an email for every order
   - Public contact email and phone, shown in the footer and order emails
2. **Send test email** (Settings page) to confirm Amazon SES works.
3. **Products**: the six drinks from `npm run seed` come with photos. Set the real prices and stock, and fill in **Caffeine (mg)**, which is left empty on purpose.
4. **Account**: add a login for anyone else who handles orders, so nobody shares passwords.
5. Place one **test order** yourself, walk it through the statuses, then set it to *Cancelled*.

## Handling cash-on-delivery orders

Every order starts as **New**. Suggested daily routine:

| Status | Meaning | What you do |
|---|---|---|
| **New** | Customer just ordered | Check the details. For COD it's good practice to **call or text the customer** to confirm, since fake or impulse orders are the main risk with cash on delivery. |
| **Confirmed** | Customer confirmed, ready to pack | Pack the order. **Print packing slip** on the order page puts the address, items and amount to collect on one sheet. |
| **Shipped** | Handed to the courier | Put the courier's tracking number in **Internal note**. The dashboard tile "Cash with couriers" shows money not yet collected. |
| **Delivered (paid)** | Courier delivered and collected the cash | Set this once the courier pays you out. These totals feed "Collected, last 30 days". |
| **Cancelled** | Cancelled before shipping | Stock goes back automatically. |
| **Returned / refused** | Customer refused the parcel or sent it back | Stock goes back automatically. |

- Tick **Email the customer** when changing status to send an update. This only applies to *Confirmed*, *Shipped* and *Cancelled*.
- Changing a Cancelled or Returned order back to an active status takes the stock out again. If stock is too low, it refuses.
- **Orders** page: the tabs filter by status, and search finds an order by number, name, email, phone or city.
- **Export CSV** downloads the current filtered list for Excel or Google Sheets, which is handy for courier pickup lists and bookkeeping. Times are in UTC.

> Stock is reserved the moment an order is placed. That's why cancelling or a return matters: it releases the cans again.

## Products

- **New product**: name and price are required. The URL slug is created from the name.
- **Image**: JPG/PNG/WEBP, max 5 MB. Use **portrait images at 8:9, like the existing photos (1184×1328)**; other shapes get cropped at the edges. WEBP keeps pages fast. With no image, the shop draws a can in the product's **accent colour**.
- **Can size** is entered in ml and shown as fl oz, e.g. 473 → "16 fl oz (473 ml)". For multipacks, enter the size of one can.
- **Compare-at price** shows as a struck-through "was" price. Leave it empty if there's no discount.
- **Visible in shop** off hides a product without deleting it. Prefer hiding to deleting.
- **Sort order**: lower numbers show first.
- **Quick stock edit**: change the number in the Products list and press *Save*. Products at 0 show "Sold out" and can't be ordered. The dashboard lists everything with ≤ 10 left.
- **Deleting** a product keeps past orders intact, because they store the product name and price at the time of purchase.
- Multipacks (e.g. "12-pack") are separate products with their own price and stock.

## Admin accounts and passwords

- **Account → Change your password**, minimum 10 characters.
- **Account → Add admin / Remove** to manage other users. A removed admin is logged out on their next click.
- After 10 failed login attempts, logins from that address are paused for 15 minutes.
- **Forgot your password?** SSH into the server and reset it:

  ```bash
  cd /var/www/cherrylabs && npm run create-admin -- you@example.com "new-long-password"
  ```

## Backups and restore

Nightly backups land in `/var/www/cherrylabs/backups/` (see guide 2 §11). Each one is a `store-<date>.db` file plus the `uploads/` folder.

**Restore** (replaces all current data with the backup):

```bash
cd /var/www/cherrylabs
sudo systemctl stop cherrylabs
cp data/store.db data/store.db.before-restore            # safety copy
rm -f data/store.db-wal data/store.db-shm
cp backups/store-2026-12-16T03-30-00.db data/store.db    # pick the backup you want
cp -r backups/uploads/. data/uploads/
sudo systemctl start cherrylabs
```

**Moving to a new server**: set up the new droplet with guide 2, but before step 8 copy the old server's `data/` folder and `.env` over with `scp -r`.

## Good to know

- **Prices** you change apply to new orders only. Existing orders keep the price they were placed at.
- The checkout honeypot, rate limit (10 orders / 15 min per IP) and CSRF protection block most bots. If a fake order still gets through, just cancel it.
- **Legal:** check your country's rules for selling high-caffeine drinks online, such as age limits, mandatory labelling and consumer withdrawal rights. Add a Terms page and Privacy notice if required. Customer names, addresses and phone numbers are personal data (GDPR in the EU), so only admins should have access and backups should be kept safe.
