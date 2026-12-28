# Deployment

Status: **prepared, not live.** Two free setups are built and tested, but neither has been put online. Going live needs the owner's approval (charter §2) and, before inviting the public, a legal review of the policy pages.

| | Render + Neon (chosen for now, 2026-12-28) | One Oracle server (kept for later) |
|---|---|---|
| Card needed | No | Yes, for Oracle's identity check |
| Good for | A demo | A small real launch |
| Files | `render.yaml`, `infrastructure/render/` | `infrastructure/production/` |

# Render + Neon

## Shape
- **`playjoyloop.onrender.com`**: one free Docker service in Singapore with the website and the API behind a small Caddy proxy. The API answers under `/api/v1` on the website's own address. That is deliberate: `onrender.com` is on the Public Suffix List, so a second address would count as another site and Safari would block its sign-in cookies.
- **`playjoyloop-games.onrender.com`**: the games as a free static site. Its security headers are in `render.yaml`, and a test keeps them equal to the games server's.
- **Neon** (AWS Singapore): the Postgres database.
- **Brevo**: sends email on port 2525, because Render's free plan blocks 25, 465 and 587.

## First setup
1. Neon: create a project in AWS Singapore. Copy the **direct** connection string (connection pooling switched off).
2. Brevo: verify the sender address, then create an SMTP key. The setting is `SMTP_URL=smtp://<login, with @ written as %40>:<SMTP key>@smtp-relay.brevo.com:2525?requireTLS=true`.
3. Render: **New → Blueprint**, pick this repository, and fill in `ADMIN_EMAIL`, `DATABASE_URL`, `SMTP_URL` and `MAIL_ADDRESS` (the verified sender). Applying the Blueprint puts the site online.
4. If Render adds letters to an address because the name is taken, change `SITE_HOST`, `GAMES_HOST`, `WEB_ORIGIN` and `frame-ancestors` in `render.yaml` to match, and push.
5. Sign in with `ADMIN_EMAIL` and the `ADMIN_PASSWORD` that Render generated (service → Environment), change the password, and turn on two-step sign-in. Admin pages stay closed until then. Both settings are ignored once an admin exists.

Updates: Render deploys each new version of `main` after CI passes.

## Limits to know
- The service sleeps after 15 minutes without visitors. The next visitor waits about a minute.
- Uploaded pictures and clips are lost at every restart or sleep. Their entries stay in the database without a file.
- Neon's free plan gives 100 compute hours a month (about 400 hours awake at the smallest size) and 5 GB of transfer. When they run out, the site is down until the next month. Render's free plan gives 750 hours a month.
- Neon keeps 6 hours of history to go back to, and there are no other backups. Use `scripts/backup.sh` with the Neon connection string for a copy; its `pg_dump` must be at least as new as the database.
- Brevo's free plan sends 300 emails a day, and mail from a Gmail address goes out under a Brevo address. Brevo may need to activate sending first.
- Developer uploads are not served by the static games site. The developer portal must stay off here.

## Testing this setup
`sudo infrastructure/render/test/run.sh` runs the real image with 512 MB of memory and two unrelated site names. It checks playing, sign-in, email, rate limits, a dropped database connection, and sleeping and waking. With `APP_CPUS=0.1` (Render's free size) waking took 36 seconds. CI runs it in Chromium and WebKit (job `render-setup`). Not covered until the accounts exist: Render, Neon and Brevo themselves.

# One Oracle server

## Shape
One Arm server on Oracle Cloud's Always Free tier (2 CPUs, 12 GB memory) runs everything with Docker Compose. Files: `infrastructure/production/`. (`infrastructure/docker/` is for local development only.)

| Address | Serves |
|---|---|
| `SITE_HOST`, e.g. `joyloop.duckdns.org` | Website |
| `api.SITE_HOST` | API |
| `GAMES_HOST`, e.g. `joyloop-games.duckdns.org` | Games. Must be a separate name, so games can never reach the website's cookies (SEC-008). Two DuckDNS names count as separate sites. |

Only Caddy is open to the internet (ports 80 and 443). It gets and renews the HTTPS certificates. The database, API and website are reachable only inside the server.

## Before you start
- Oracle Cloud server: Ubuntu 24.04, shape `VM.Standard.A1.Flex`, 2 OCPUs, 12 GB memory, a public IP address, and ports 80 and 443 allowed in the network's security list.
- Two DuckDNS names pointing at that IP address. `api.` in front of a DuckDNS name works by itself; with your own domain, add an `api` record too.
- A Gmail app password (16 letters).
- Recommended: a private Object Storage bucket with a pre-authenticated request (target *Bucket*, access *Permit object writes*, expiry years ahead). Its link ends in `/o/`. It lets the server add backups but not read them.

## First setup
```
sudo apt-get update && sudo apt-get install -y git
sudo git clone https://github.com/rinapatel16/html5-gaming-platform /opt/joyloop
sudo /opt/joyloop/infrastructure/production/setup.sh
```
It installs Docker, asks for the addresses, email and backup link, creates the secrets, starts the site, takes and schedules backups, checks the public addresses and creates the admin account. It is safe to run again. Secrets are in `infrastructure/production/.env`, readable by root only and never in git.

The admin password is random and shown once. Admin pages open only after two-step sign-in is turned on in the profile. Ads, payments, coins and the shop start switched off, and the test payment provider is refused in production.

## Everyday commands
Run in `/opt/joyloop/infrastructure/production`.

| To | Run |
|---|---|
| Install the newest version from GitHub (backs up first; the site is briefly offline) | `sudo ./update.sh` |
| Back up now | `sudo ./backup.sh` |
| Put a backup back | `sudo ./restore.sh backups/joyloop-<date>.dump backups/joyloop-files-<date>.tar.gz` |
| Create or recover an admin | `sudo ./create-admin.sh you@example.com` |
| See what is running | `sudo docker compose ps` |
| Read the logs | `sudo docker compose logs --tail 100 api web caddy` |
| Change a setting | `sudo nano .env`, then `sudo ./deploy.sh` |

## Backups
Every night at 02:30 UTC the database and uploaded files are saved in `backups/` (14 days). With a backup link they are also copied to Object Storage under repeating names (31 days of database, 7 days of uploads), so the space used stays bounded. The last result is in `backups/last-run.log`; nothing alerts you if a backup fails, so check it now and then.

If the server is lost: create a new one, point the DuckDNS names at it, run the setup, download the newest backup from the bucket in the Oracle console, copy it and its `.sha256` file into `backups/`, and run `restore.sh`. Then run `create-admin.sh`: the new server has a new `TOKEN_SECRET`, so everyone signs in again and two-step sign-in has to be set up again.

## Problems
- **The site does not open.** Check that both DuckDNS names show the server's public IP, and that the security list allows TCP 80 and 443 from `0.0.0.0/0`. Then read `sudo docker compose logs caddy` and run `setup.sh` again.
- **Email is refused.** Create a new Gmail app password, replace the letters between `:` and `@smtp.gmail.com` in `SMTP_URL` in `.env`, and run `sudo ./deploy.sh`.
- **"Out of host capacity" in Oracle.** Oracle has no free Arm servers in that place at the moment. Try another availability domain or try again later.

## Limits to know
- Oracle may take back an Always Free server when, over 7 days, CPU, network and memory use all stay under 20%. Keep the off-server backups on.
- Gmail limits how many emails an account can send a day. It suits a small launch, not a large one.
- Web push stays off (no VAPID keys are set), and Redis and Meilisearch are not used: one server does not need them.

## Testing this setup
`sudo infrastructure/production/test/run.sh` runs the real `setup.sh` with throwaway certificates and a mail catcher, then checks HTTPS, playing a game, live updates, email, admin sign-in, open ports, backup, off-server copy, restore and a repeated setup. CI runs it on an Arm machine (job `production-setup`). Not covered until there is a server: Oracle's own network, real certificates, DuckDNS and Gmail.
