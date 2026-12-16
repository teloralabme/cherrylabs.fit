# 3 · Email with Amazon SES

Two separate jobs:

- **A. Sending.** The shop emails customers (order confirmation, confirmed / shipped / cancelled) and emails you for every new order. *Required.*
- **B. Receiving / forwarding.** Mail sent to `orders@cherrylabs.fit` or `support@cherrylabs.fit` lands in your Gmail (or any inbox). *Optional.*

Pick **one AWS region** and use it everywhere, e.g. `eu-central-1` (Frankfurt), `eu-west-1` (Ireland) or `us-east-1`. Your SES identities, SMTP endpoint and receiving rules all belong to that region. Not every region supports *receiving* email, so if you want part B, check "Email receiving endpoints" in the SES docs first and choose a region on that list.

---

## A. Sending order emails

### A1. Verify your domain (with DKIM)

AWS Console → **Amazon SES** → **Configuration → Identities → Create identity**

1. Identity type: **Domain**, enter `cherrylabs.fit`.
2. Tick **Use a custom MAIL FROM domain** → `mail.cherrylabs.fit` (improves deliverability; "Behavior on MX failure": *Use default*).
3. DKIM: **Easy DKIM**, **RSA_2048_BIT**, leave "Publish DNS records to Route 53" on only if your DNS is in Route 53.
4. Create.

SES now lists DNS records to add at your DNS provider (registrar or DigitalOcean → Networking → Domains):

| Type | Name | Value | Why |
|---|---|---|---|
| CNAME ×3 | `xxxx._domainkey` | `xxxx.dkim.amazonses.com` | DKIM signing |
| MX | `mail` | `10 feedback-smtp.<region>.amazonses.com` | custom MAIL FROM |
| TXT | `mail` | `"v=spf1 include:amazonses.com ~all"` | SPF for MAIL FROM |
| TXT | `_dmarc` | `"v=DMARC1; p=none; rua=mailto:you@example.com"` | DMARC (add yourself; start with `p=none`) |

> Some DNS panels add the domain automatically. If SES says the name is `abc._domainkey.cherrylabs.fit`, enter only `abc._domainkey`.

Wait until the identity shows **Verified** and DKIM **Successful**. That's usually minutes, sometimes up to 72 h.

### A2. Get out of the sandbox

New SES accounts are in **sandbox** mode: they can only send to addresses you have verified, which is useless for customer emails.

SES → **Account dashboard → Request production access**:

- Mail type: **Transactional**
- Website URL: `https://cherrylabs.fit`
- Use case description (example):
  > We run a small online shop for energy drinks. SES sends only transactional emails: order confirmations and order status updates to customers who placed an order on our website, and new-order notifications to our staff. We do not send marketing email. Recipients are customers who entered their address at checkout. Bounces and complaints are monitored via SNS email notifications and the addresses are removed.

Approval usually takes up to ~24 h. While waiting, verify your own email address (**Identities → Create identity → Email address**) so you can test.

### A3. Create SMTP credentials

SES → **SMTP settings** → note the **SMTP endpoint** (e.g. `email-smtp.eu-central-1.amazonaws.com`) → **Create SMTP credentials** → create the IAM user → **download the credentials**.

> SMTP credentials are **not** your AWS access keys. They are a separate username and password shown once. Keep the CSV safe.

### A4. Put them in `.env` on the droplet

```bash
deploy$ nano /var/www/cherrylabs/.env
```

```
SMTP_HOST=email-smtp.eu-central-1.amazonaws.com
SMTP_PORT=2587
SMTP_USER=AKIA................
SMTP_PASS=................................
MAIL_FROM=Cherry Labs <orders@cherrylabs.fit>
MAIL_REPLY_TO=support@cherrylabs.fit
```

```bash
deploy$ sudo systemctl restart cherrylabs
```

> **Why port 2587?** DigitalOcean blocks outgoing ports 25, 465 and 587 on new droplets. SES accepts the same STARTTLS connection on **2587** (and TLS on 2465), which DigitalOcean doesn't block.

`MAIL_FROM` must be at your verified domain. Any address works, such as `orders@`, `hello@` or `no-reply@`.

### A5. Test

1. **Admin → Settings → Send test email.** It checks the SMTP connection and sends a message.
2. Set **New-order notification email** in Settings.
3. Place a test order on the shop with your own email address, then cancel it in the admin panel. Cancelling restores the stock.

In Gmail, open the email → ⋮ → **Show original**. You want **SPF: PASS, DKIM: PASS, DMARC: PASS**.

### A6. Bounces and complaints (recommended)

AWS suspends accounts with high bounce or complaint rates, so watch them:

1. **Amazon SNS → Topics → Create topic** (Standard), e.g. `ses-feedback` → **Create subscription** → protocol *Email* → your address → confirm the email.
2. SES → Identities → `cherrylabs.fit` → **Notifications** → Feedback notifications → set **Bounce** and **Complaint** to `ses-feedback`.

If a customer address bounces, correct it on the order (phone the customer). Keep the reputation metrics on the SES Account dashboard green.

### Sending troubleshooting

| Problem | Fix |
|---|---|
| Test says *"SMTP is not configured"* | `SMTP_HOST` empty, or you didn't restart the service |
| *Connection timeout* | Port blocked. Use `SMTP_PORT=2587`. Test with `nc -vz email-smtp.<region>.amazonaws.com 2587` |
| *535 Authentication Credentials Invalid* | Wrong SMTP user/password, or region of `SMTP_HOST` ≠ region where you created them |
| *554 Message rejected: Email address is not verified* | Still in sandbox, or `MAIL_FROM` domain isn't the verified identity |
| Emails land in spam | Check DKIM/SPF/DMARC pass, use the custom MAIL FROM, avoid "no-reply" style subjects |
| Where are send errors? | `sudo journalctl -u cherrylabs \| grep mail`. Checkout never fails because of email; errors are only logged |

---

## B. Receiving & forwarding mail to your inbox (optional)

Goal: customers can write to `support@cherrylabs.fit` (also the `Reply-To` of order emails) and it arrives in your Gmail. SES can't forward on its own. The chain is:

```
sender → MX → SES receipt rule → S3 bucket (raw email) → Lambda → SES send → your Gmail
```

> **Simpler alternative:** many registrars offer free email forwarding, as do services like ImprovMX or Cloudflare Email Routing. If yours does, use it and skip part B. Only one service can own the domain's MX record.

### B1. S3 bucket for incoming mail

S3 → **Create bucket**, e.g. `cherrylabs-inbound-mail` (same region, block all public access on). Then:

- **Permissions → Bucket policy** (replace bucket name and your 12-digit account ID):

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Sid": "AllowSESPuts",
    "Effect": "Allow",
    "Principal": { "Service": "ses.amazonaws.com" },
    "Action": "s3:PutObject",
    "Resource": "arn:aws:s3:::cherrylabs-inbound-mail/*",
    "Condition": { "StringEquals": { "AWS:SourceAccount": "123456789012" } }
  }]
}
```

- **Management → Lifecycle rule:** expire objects after 30 days, so old mail doesn't pile up.

### B2. The forwarding Lambda

Lambda → **Create function** → *Author from scratch*, name `ses-forwarder`, runtime **Node.js 22.x** (or 20.x).

1. **Code:** replace `index.mjs` with [`deploy/ses-forwarder/index.mjs`](../deploy/ses-forwarder/index.mjs) → **Deploy**.
2. **Configuration → General:** timeout **30 s**, memory 256 MB.
3. **Configuration → Environment variables:**

| Key | Value |
|---|---|
| `BUCKET` | `cherrylabs-inbound-mail` |
| `PREFIX` | `inbound/` (must match the receipt rule below) |
| `FORWARD_TO` | `you@gmail.com` (comma-separate several) |
| `FROM_ADDRESS` | `forwarder@cherrylabs.fit` (any address on your verified domain) |

4. **Configuration → Permissions →** click the role name → **Add permissions → Create inline policy → JSON:**

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "s3:GetObject", "Resource": "arn:aws:s3:::cherrylabs-inbound-mail/*" },
    { "Effect": "Allow", "Action": ["ses:SendEmail", "ses:SendRawEmail"], "Resource": "*" }
  ]
}
```

The forwarded mail arrives **from** `forwarder@cherrylabs.fit` with the sender's name shown, and **Reply-To** set to the original sender, so pressing *Reply* in Gmail answers the customer directly. SES won't let you forward with the customer's own address as sender, which is why it's rewritten this way.

> Still in the SES sandbox? Then `FORWARD_TO` must be a verified email identity.

### B3. Receipt rule

SES → **Configuration → Email receiving → Create rule set** (e.g. `inbound`) → **Set as active** → **Create rule**:

1. Recipients: `support@cherrylabs.fit`, `orders@cherrylabs.fit`, or just `cherrylabs.fit` for every address
2. Actions, in this order:
   1. **Deliver to S3 bucket** → `cherrylabs-inbound-mail`, object key prefix `inbound/`
   2. **Invoke AWS Lambda function** → `ses-forwarder`, invocation type *Event* (let SES add the permission when asked)
3. Spam and virus scanning: on

### B4. MX record

At your DNS provider:

| Type | Name | Value |
|---|---|---|
| MX | `@` | `10 inbound-smtp.<region>.amazonaws.com` |

Remove any other MX records on `@`. This replaces any mailbox you previously had at this domain.

### B5. Test

Send an email from another account to `support@cherrylabs.fit`. It should show up in your Gmail within a minute. If not:

- S3 bucket: is there a new object under `inbound/`? If not, check the MX record and that the rule set is **active**.
- Lambda → **Monitor → View CloudWatch logs**: errors such as *AccessDenied* mean the permissions in B2 are wrong. *Email address is not verified* means you're in the sandbox (see the note in B2).

**Replying as `support@cherrylabs.fit` from Gmail (optional):** Gmail → Settings → Accounts → *Send mail as* → add `support@cherrylabs.fit` → SMTP server = your SES SMTP endpoint, port 587, the SES SMTP credentials from A3. Gmail sends a verification code, and it arrives through your new forwarder.
