# Lumen

**An open-source OSINT Evidence Management System (EMS) by Lumen Forensics.**

Lumen helps an investigator register, preserve and account for digital evidence. Every file is
fingerprinted with SHA-256, encrypted in an isolated vault, and tracked in a tamper-evident chain of
custody, from the moment it is collected to the moment it is handed over.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/dashboard-dark.png">
  <img src="docs/images/dashboard.png" alt="The Lumen dashboard in Safari, showing open cases, evidence totals, integrity status and the chain of custody">
</picture>

- **Cases.** Open cases, move them through *Intake → Active → Review → Closed → Archived*, keep
  timestamped notes.
- **Evidence registration.** Upload any file. It is hashed in your browser, hashed again by the vault,
  and only registered if both SHA-256 values match. SHA-1 and MD5 are recorded for legacy tools.
- **Collection plan.** Every exhibit records what a collection plan asks for: ID, task, source, date,
  URL, key info, tags and a rating. Ratings use the Admiralty code: source reliability (A–F) and
  information credibility (1–6), e.g. *B2*. The fields can be edited later, with the previous values
  kept in the chain of custody, and they are included in search, CSV and case exports.
- **Web capture.** Paste a URL. Lumen opens it in a fresh, isolated browser and preserves a full-page
  screenshot, rendered HTML, an MHTML archive, HTTP headers, redirect chain, remote IP, TLS certificate
  and DNS records, all hashed and sealed as one exhibit.
- **Social media recognition.** URLs from X, Facebook, Instagram, TikTok, LinkedIn, YouTube,
  Telegram, Reddit and about a dozen more platforms are recognised as you type them, with the
  platform's icon and the account handle shown in the evidence list.
- **Snapshots and compare.** Capture the same page again later. Every snapshot is its own sealed
  exhibit in a series, and a compare page shows the screenshots and text side by side.
- **Metadata extraction.** ExifTool reads metadata from uploaded files in its own sandboxed
  service, without network access.
- **AI summaries.** Optionally summarise an exhibit with a model of your choice through
  [Melious](https://melious.ai), an EU-only inference API. See [AI summaries](#ai-summaries).
- **Case graph.** Lay out a case's evidence next to people, accounts, organisations, domains, email
  addresses, phone numbers and locations, and link them. Add your own node types, such as vehicles or
  crypto wallets, with an icon and colour. Breaches found by breach checks appear on it too, linked to
  the exhibits they were found through, and each type can be shown or hidden. Every link and removal is recorded in the chain of custody.
- **Monitors.** Watch web pages and file URLs for changes, removal and return from a collector
  server you deploy, with in-app alerts. See [Monitors and the collector](#monitors-and-the-collector).
- **Chain of custody.** Every action, including views and downloads, is an append-only event whose
  hash includes the previous event's hash. Edits, deletions or reordering are detectable.
- **Integrity checks.** Stored evidence is re-hashed on a schedule (default every 24h) and on demand.
- **Court-ready export.** One click produces a zip with the evidence, a manifest, the custody log,
  a printable chain-of-custody report and `SHA256SUMS`. It can be verified offline, without Lumen.
- **Hardware security keys.** Register a YubiKey or other FIDO2 key and the vault starts locked:
  evidence can only be decrypted and viewed after you touch your key. See
  [Security keys](#security-keys).
- **Search** across cases, evidence, URLs, filenames and hashes (⌘K). Tables can be sorted,
  filtered and have their columns chosen. Light and dark themes.
- **Integrations.** Connect outside sources with your own API key. The first is
  [DeHashed](https://dehashed.com): check email addresses and domains from your evidence for known
  breaches. See [Integrations](#integrations).

## Quick start

Requirements: Docker with Compose, and `openssl`.

```sh
git clone https://github.com/subsll/Lumen.git
cd Lumen
./scripts/setup.sh            # creates .env with a new vault master key
docker compose up -d --build
```

Open **http://localhost:8080**, go to **Settings**, and enter your name. It is recorded as the actor
on every custody event.

> **Back up `LUMEN_MASTER_KEY` from `.env`.** It decrypts the vault. If you lose it, your stored
> evidence cannot be recovered. Keep a copy offline and separate from your data backups.
> Or register a security key (below): it replaces this key, and the recovery code becomes your backup.

## Security keys

Lumen can require a hardware security key, such as a YubiKey 5, to unlock the vault. Once a key is
registered:

- The vault **starts locked** on every boot. Nothing is served, not even case titles, until someone
  unlocks it in the browser by entering the key's PIN and touching it.
- The master key in `.env` is **replaced**. Registering the first key generates a new master key that
  exists only wrapped by your security keys and a recovery code (`keyslots.json` in the vault volume),
  and re-wraps every stored file's key under it. The old `LUMEN_MASTER_KEY`, and any copy or backup
  of it, no longer decrypts anything. While locked, the vault does not hold the master key in memory.
- Lumen **locks itself** after `LUMEN_IDLE_TIMEOUT` (default 15 minutes) without activity, or when you
  click **Lock vault**.
- Unlocking, locking, and adding or removing keys are **recorded in the chain of custody**.

**Set it up.** Open Lumen at **http://localhost:8080** (security keys do not work on an IP address
such as `127.0.0.1`), go to **Settings → Security keys**, and register your key. Then:

1. Store the **recovery code** you are shown offline. It is the only way in if every key is lost.
2. Register a **second key** as a backup.
3. Delete the old `LUMEN_MASTER_KEY` line from `.env`. It no longer works, so this is only tidying up.

Replacing the master key only rewrites a 60-byte header per file, so it takes seconds. The evidence
itself, and its SHA-256, does not change. If Lumen stops during re-encryption, it finishes on the
next unlock; keep `LUMEN_MASTER_KEY` in `.env` until Settings no longer says it is unfinished.

**How it works.** Lumen uses the WebAuthn PRF extension (CTAP2 `hmac-secret`). The key computes an
HMAC from a secret that never leaves the key, and that 32-byte result unwraps the master key
(HKDF-SHA256, then AES-256-GCM). User verification is required, so a stolen key without its PIN is
not enough. You need a key with `hmac-secret` support (YubiKey 5 series or newer, and most
current FIDO2 keys) and a current version of Chrome, Edge, Firefox or Safari.

**Limits.** This protects data at rest: a copied disk, a stolen backup or a leaked `.env`. It does not
protect a machine while Lumen is unlocked, and integrity checks and metadata extraction pause
while the vault is locked (they resume on the next unlock). The database (case titles, notes,
custody log) is not encrypted by the vault, but it is not served while locked. To protect it at
rest too, keep Docker's data on an encrypted disk (FileVault, BitLocker or LUKS).

## AI summaries

In **Settings**, add a Melious API key and choose a model. Each exhibit then has a **Summarise**
button.

- The API key is encrypted in the vault like evidence. Only a short hint is kept in the database.
- What is sent: the exhibit's registration record, network details (headers, DNS, TLS, redirects),
  file metadata and its readable text (HTML is reduced to visible text), capped in length. Files
  and screenshots themselves are not uploaded. Captured content is marked as untrusted, so the
  model is told never to follow instructions found in it.
- Every summary is kept, append-only, with the model, token counts and the SHA-256 of exactly
  what was sent. Setting or removing the key and every summary are recorded in the chain of custody.
- A summary is an investigator's aid, not evidence: it is shown next to the exhibit, never inside it.

## Integrations

Under **Integrations**, connect DeHashed with an API key from an account that has a search
subscription. Each exhibit then has a **Breach check** card. It lists the email addresses and
domains found in the exhibit's details and readable text, and you can type in others.

- Nothing is checked automatically. Each check sends only the address or domain you pick to
  DeHashed and costs one search credit.
- Lumen shows which breaches matched and the leaked records: email addresses, names, phone numbers,
  addresses and so on. They are personal data, so they are encrypted in the vault. Passwords and
  password hashes are never shown or stored, only mentioned as leaked.
- One check reads up to 10,000 records. Lumen tells you when a domain has more than that.
- Every check is kept, append-only, recorded in the chain of custody and included in the case
  export, records included. The API key is encrypted in the vault.

## Monitors and the collector

Monitors watch web pages and file URLs for changes, removal and return. They run on a
**Lumen Collector**: a small server you deploy, so checks come from its IP address (not yours)
and keep running while your computer is off.

```bash
# on the server (a home/office mini PC gives a residential IP; a VPS works too)
docker compose -f collector.yml up -d --build
docker compose -f collector.yml exec collector lumen-collector pairing-code
```

Then in Lumen: **Settings → Collector**, enter `https://<server>:9443` and the code.

- **Pairing.** The one-time code authenticates both sides (HMAC over their keys), then they talk
  mutual TLS with pinned certificates. Put the port behind WireGuard/Tailscale with
  `COLLECTOR_BIND` to keep it off the internet.
- **Evidence stays local.** The collector seals each capture for your Lumen (X25519 + AES-256-GCM)
  and signs every check (Ed25519) when it is made. Lumen verifies the signature and hashes, stores
  the capture in the vault, then the collector deletes it.
- **What is captured.** The first check, and every change, removal or return, as the next capture in
  the exhibit's series, with the collector's signed record (`collection.json`), extracted page data
  (meta tags, JSON-LD) and embedded page data (`__NEXT_DATA__` and similar).
- **Change detection.** Visible text is compared after removing relative times and clock times;
  optionally only part of the page (`main, #content`) and with extra ignore patterns. A 404 is
  confirmed twice before a page counts as removed; login walls, bot checks and rate limits count as
  inconclusive, never as removed.
- **Alerts** are in-app only (sidebar badge, Monitors inbox, optional browser notification).
- `COLLECTOR_PROXY` routes all checks through a SOCKS or HTTP proxy.

**Collector settings** (environment or a `.env` next to `collector.yml`):

| Variable | Default | Purpose |
|---|---|---|
| `COLLECTOR_NAME` | `Lumen Collector` | Name shown in Lumen. |
| `COLLECTOR_BIND` | `0.0.0.0` | Address the port is published on, e.g. a WireGuard or Tailscale address. |
| `COLLECTOR_PORT` | `9443` | Published port. |
| `COLLECTOR_PROXY` | none | Proxy for all checks, e.g. `socks5://host:1080` or `http://user:pass@host:3128`. |
| `COLLECTOR_DB_PASSWORD` | `collector` | Password of the collector's own database. Set a random one. |

**Running it on a small VPS.** A 1 CPU / 1 GB server is enough, with some swap. Building the images
on such a machine can run out of memory, so you can build them elsewhere and copy them over:

```sh
cd backend
docker buildx build --platform linux/amd64 --target collector -t lumen-collector-collector --load .
docker buildx build --platform linux/amd64 --target capture -t lumen-collector-capture --load .
docker save lumen-collector-collector lumen-collector-capture | gzip | ssh root@<server> 'gunzip | docker load'
# then on the server: docker compose -f collector.yml up -d --no-build
```

Remember to allow TCP 9443 in your hosting provider's firewall, ideally only from your own IP
address. Note that sites such as social networks recognise datacenter IP addresses and challenge
them more often; those checks show up as inconclusive. A residential IP or `COLLECTOR_PROXY` helps.

## Architecture

```
browser ──► proxy (Caddy, localhost:8080)
              ├──► web      Next.js + Tailwind + shadcn/ui
              └──► api      Go: cases, evidence, custody chain, search, export
                     ├──► vault    Go: encrypted, content-addressed storage   [internal network]
                     ├──► db       PostgreSQL                                 [internal network]
                     ├──► metadata Go + ExifTool                              [internal network]
                     ├──► capture  Go + headless Chromium                     [internet egress only]
                     └──► collector (optional, on your server, mutual TLS)
                            └──► capture + db   runs monitor checks from the server's IP
```

| Service | What it does |
|---|---|
| `proxy` | The only published port, bound to `127.0.0.1`. Routes `/api/*` to the API and everything else to the web app. |
| `web` | Next.js App Router UI. Server components read from the API; uploads stream through the proxy. |
| `api` | Go (stdlib `net/http`, `pgx`). Owns all business logic and writes every custody event in the same transaction as the change it records. |
| `vault` | Stores each file under the SHA-256 of its content, encrypted with a per-file AES-256-GCM key wrapped by the master key. Files are written once (mode `0400`). Lives on an internal network with no internet access; only the API can reach it, using a shared token. |
| `capture` | Runs one fresh headless Chromium per capture with a throwaway profile. Refuses private and LAN addresses by default. |
| `metadata` | Runs ExifTool on uploaded files as an unprivileged user, on a network with no internet access, using a shared token. |
| `db` | PostgreSQL. Triggers forbid updating or deleting custody events and artifacts, and deleting cases or evidence. |
| `collector` | Optional, deployed separately with `collector.yml`. Schedules monitor checks, signs each check and seals captures for your Lumen. Holds no readable evidence. |

### How the chain of custody works

Each event's hash is SHA-256 over a length-prefixed encoding of its sequence number, id, case,
evidence, action, actor, details, timestamp and **the previous event's hash**
(see [`backend/internal/custody/chain.go`](backend/internal/custody/chain.go)). Changing any past event
changes its hash and breaks every link after it. **Chain of Custody → Verify entire chain**
recomputes the whole log.

Database triggers stop ordinary edits. The hash chain catches anyone who bypasses them, such as a
database superuser. To protect against someone rewriting the *entire* chain, record the **head hash**
somewhere outside Lumen at key moments, for example in your case notes, an email to yourself, or
a signed report.

### Vault encryption format

`magic | wrap nonce | wrapped data key | chunk*`, where each 64 KiB chunk is sealed with
AES-256-GCM using a nonce built from the chunk index and a final-chunk flag. Reordered, dropped or
truncated chunks fail authentication. See
[`backend/internal/vaultcrypto/stream.go`](backend/internal/vaultcrypto/stream.go).

## Verifying an export

```sh
unzip LUM-2026-0001_export_*.zip && cd LUM-2026-0001
shasum -a 256 -c SHA256SUMS                 # macOS  (Linux: sha256sum -c SHA256SUMS)

# or check files and custody events together:
cd backend && go run ./cmd/lumen-verify ../LUM-2026-0001_export_*.zip
```

## Configuration

All settings live in `.env` (generated by `scripts/setup.sh`):

| Variable | Default | Purpose |
|---|---|---|
| `LUMEN_MASTER_KEY` | generated | 32-byte base64 key that wraps every file key. **Back it up.** Replaced, and no longer needed, once you register a security key. |
| `VAULT_TOKEN` | generated | Shared secret between the API and the vault. |
| `METADATA_TOKEN` | generated | Shared secret between the API and the metadata service. |
| `METADATA_MAX_BYTES` | `1073741824` | Largest file (in bytes) sent to ExifTool. |
| `POSTGRES_PASSWORD` | generated | Database password. |
| `LUMEN_PORT` | `8080` | Port on `127.0.0.1` where Lumen is served. |
| `VERIFY_INTERVAL` | `24h` | How often stored evidence is re-hashed automatically. |
| `CAPTURE_ALLOW_PRIVATE` | `false` | Allow capturing pages on private or LAN addresses. |
| `CAPTURE_USER_AGENT` | browser default | Override the capture browser's User-Agent. |
| `LUMEN_IDLE_TIMEOUT` | `15m` | With security keys: lock the vault after this long without activity (minimum `1m`). |
| `LUMEN_ALLOWED_HOSTS` | `localhost,127.0.0.1,api` | Host names the API accepts (blocks DNS-rebinding attacks). |

## Security notes

Lumen is built for **one investigator on their own machine**. Without a security key it has no login;
with one, every request needs a session that only unlocking with the key (or recovery code) creates.

- It listens on `127.0.0.1` only. Do not expose it to a network without putting authentication in front.
- Write requests must carry an `X-Lumen-Request` header, so other websites cannot forge them
  (cross-site request forgery), and the API rejects unknown `Host` headers (DNS rebinding).
- Evidence is served with `Content-Security-Policy: sandbox` and only images, PDFs, media and plain
  text can be viewed inline. Captured HTML is always downloaded, never rendered inside Lumen.
- The vault is protected by Docker network isolation and encryption at rest. It is not a hardware
  enclave. Without a security key, anyone who controls your Docker host can read the master key
  from the environment. With one, the master key is never on disk unwrapped, and it is only in
  memory while Lumen is unlocked. Backups of the vault volume made before you registered a key can
  still be decrypted with the old `LUMEN_MASTER_KEY`; delete those, or keep them as safely as the key.

## Development

```sh
docker compose up -d db vault capture           # backing services
cd backend && go test ./... && go run ./cmd/api   # needs DATABASE_URL, VAULT_URL, VAULT_TOKEN, CAPTURE_URL
cd web && npm install && npm run dev               # http://localhost:3000, proxies /api to :8080
```

The internal services aren't published to the host, so for host-side development either publish their
ports in a `docker-compose.override.yml` or run the whole stack with `docker compose up --build`.

## Roadmap

- Social profile monitors with extractors for X, Facebook, Instagram, TikTok and LinkedIn
  (usernames, timestamps, creation dates and data embedded in the page)
- Rotating investigation accounts per platform on the collector, with realistic browser fingerprints
- Live browser view of the collector
- More integrations: Have I Been Pwned, Intelligence X, Shodan, Hunter and VirusTotal
- RFC 3161 trusted timestamps for evidence hashes and custody head hashes
- WARC output for web captures
- PDF chain-of-custody report
- Multi-user mode with authentication and per-user signing keys
- Server-side master keys in an HSM (PKCS#11 / YubiHSM, OpenBao)

## License

[MIT](LICENSE) © Lumen Forensics
