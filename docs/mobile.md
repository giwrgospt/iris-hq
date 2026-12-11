# Iris HQ on iPhone

## What it is

A page for Iris HQ on your iPhone, added as a "web app" on your home screen. It follows the language you set on the desktop (Greek or English).

**Tabs:**
- **Board**: Projects, plans, tasks, who's working, refreshes every 5 seconds
- **Approvals**: Approve / Changes / Reject with optional comment (for plans and approvals)
- **Iris**: Send a message to Pi as `[phone] …` after confirmation; view latest replies

## Requirements

- Tailscale installed on your PC and iPhone with the same account
- PC and Iris HQ running

## Enabling it

1. Click **Settings** → **«Phone»** → **«Phone page»**
2. HQ opens a local server only on `127.0.0.1:47821`
3. Runs `tailscale serve` — visible only to your devices, over HTTPS

## Pairing

1. Click **«Copy»** the pairing link (contains a secret key — treat it like a password, don't share screenshots or QR codes)
2. Open it in Safari on your iPhone
3. Click **Share** → **«Add to Home Screen»**
4. The key stays on your phone

## Notifications

Via the ntfy service:

1. Download the free **ntfy** app from the App Store
2. Tap **+** and paste the **«Subscription link»** from the phone page (or just the topic)
3. Tap **«Test notification»** to verify

When a plan awaits approval, your phone receives a notification with the approval title and an **Open** button (if the phone page is set up). Approving or rejecting happens on the phone page or desktop only.

## Security

### Phone page (Tailscale)

- **Network**: Nothing on the internet/router; Tailscale only (your devices)
- **Key**: 32+ bytes, secret and critical — grants permission to type commands to Pi, start Pi from the phone, and view HQ data. Don't share screenshots of the link or QR code; rotate the key immediately if leaked. Stored on your PC (never in the repo)
- **Rate limiting**: After 10 wrong attempts in 5 minutes, the mini-HQ refuses all connections (including your phone) for a while
- **Key rotation**: Click **«New key»** (Settings → Phone) — immediately revokes the old one (phone needs to pair again)

⚠️ **Warning**: Messages to Iris execute commands on Pi (bash). Keep the keys secret. If your phone is lost or keys are leaked, immediately click **«New key»** and remove all devices from Tailscale.

### ntfy notifications

⚠️ **Important**: Approval titles pass through the public `ntfy.sh` server. Anyone who learns the topic can read notifications. The link contains the subscription URL — keep it secret. What HQ sends to ntfy.sh is not encrypted.

**How it works:**
- HQ generates two random topics (24-character base64url strings) on first run
- Topics are stored locally on your PC (never in the repo)
- The subscription link is `https://ntfy.sh/{topic}` — keep it secret
- HQ connects outbound-only to ntfy.sh to send notifications only; it no longer listens for responses
- Single-use approval codes expire after 24 hours
- The notification cannot approve or reject; a leaked topic only exposes approval titles

**If you use a custom ntfy server**: That server will see all notification titles (approval descriptions).

**Changing the server:**

If you want to run your own ntfy server:
1. Open `remote.json` in the app's state folder (in the HQ terminal: `echo %SATORU_DIR%`)
2. Change the `"server"` field (e.g., `"https://ntfy.example.com"`)
3. Restart HQ

The `notifyTopic` is created automatically the first time the feature is enabled. ⚠️ That custom server will see all approval titles.

## Troubleshooting

| Problem | Solution |
|---------|----------|
| **«Needs a new connection»** | Get a new pairing link from Settings |
| **«HQ is not responding»** | PC/HQ closed or Tailscale disconnected |
