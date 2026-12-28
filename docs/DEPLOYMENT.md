# Deployment

Status: **prepared, not live.** The one-server setup below is built and tested, but no server exists yet and nothing is public. Going live needs the owner's approval (charter §2) and, before inviting the public, a legal review of the policy pages.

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
