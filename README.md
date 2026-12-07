# Cold Harbour

[![CI](https://github.com/deakR/cold-harbour/actions/workflows/ci.yml/badge.svg)](https://github.com/deakR/cold-harbour/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)

Cold Harbour removes personal data from text and from application logs. A worker replaces detected values, signs the result, deletes its encrypted working copy, and appends the event to a per-tenant hash chain. Sentinel applies the same detectors to log lines before they are written.

You run this software yourself. It is not a hosted service, and it has not had a security audit.

## Quickstart

You need Docker with Compose, Go 1.25.1 or later, and Bash for `scripts/gen-certs.sh`. On Windows, run that script from Git Bash or WSL. The other commands below use PowerShell.

1. Create the local certificates.

   ```powershell
   bash scripts/gen-certs.sh
   ```

2. Set the service passwords and create a signing key. The value is the base64 form of a 64-byte Ed25519 private key. Store it. `verify` checks signatures with the matching public key.

   ```powershell
   $env:POSTGRES_PASSWORD = "change-me"
   $env:REDIS_PASSWORD = "change-me"

   $dir = New-Item -ItemType Directory -Force "$env:TEMP\ch-signkey"
   @'
   package main

   import (
   	"crypto/ed25519"
   	"crypto/rand"
   	"encoding/base64"
   	"fmt"
   )

   func main() {
   	_, priv, err := ed25519.GenerateKey(rand.Reader)
   	if err != nil {
   		panic(err)
   	}
   	fmt.Print(base64.StdEncoding.EncodeToString(priv))
   }
   '@ | Set-Content "$dir\main.go"
   Push-Location $dir; go mod init signkey 2>$null; $env:SIGNING_KEY = go run .; Pop-Location
   ```

3. Start Postgres, Redis, Vault, the control plane, and the worker. The control plane applies migrations when it starts. The API listens on `http://127.0.0.1:8081`.

   ```powershell
   docker compose up -d --build
   ```

4. Create a tenant and submit one job. `create-tenant` prints the admin API key.

   ```powershell
   $env:POSTGRES_DSN = "postgres://coldharbour:$env:POSTGRES_PASSWORD@127.0.0.1:5433/coldharbour?sslmode=verify-full&sslrootcert=docker/certs/ca.crt"
   $env:API_KEY = (go run ./cmd/coldharbour admin create-tenant --name demo).Trim()
   $h = @{ "X-API-Key" = $env:API_KEY }
   $body = @{ input = "Contact jane.doe@example.com or (555) 123-4567. SSN 123-45-6789." } | ConvertTo-Json
   $job = Invoke-RestMethod -Method Post -Uri http://127.0.0.1:8081/v1/jobs -Headers $h -ContentType "application/json" -Body $body
   Start-Sleep -Seconds 2
   Invoke-RestMethod -Uri "http://127.0.0.1:8081/v1/jobs/$($job.jobId)" -Headers $h
   ```

   A finished job includes `status`, `result`, `signature`, and `signingKeyId`. If `status` is still `QUEUED`, repeat the last command.

5. Check that tenant's ledger. The command exits non-zero when a link in the chain does not match.

   ```powershell
   $tenant = docker exec coldharbour-m7-postgres psql -U coldharbour -d coldharbour -tA -c "SELECT id FROM tenants WHERE name = 'demo'"
   go run ./cmd/verify ledger --tenant $tenant.Trim()
   ```

Stop the stack with `docker compose down`. Add `-v` to delete the Postgres volume. Compose publishes Postgres on `5433` and Redis on `6380`.

```mermaid
flowchart LR
    client[Client or dashboard] -->|API key or session| cp[Control plane]
    cp -->|encrypted job| redis[(Redis)]
    cp <-->|wrap job keys| vault[Vault]
    redis --> worker[Worker]
    worker <-->|unwrap job keys| vault
    worker -->|signed output and ledger| pg[(Postgres)]
    logs[Application logs] --> sentinel[Sentinel]
    sentinel -->|policy and long lines| cp
```

The control plane does not redact text. Redaction runs in the worker and in Sentinel.

## Dashboard

The dashboard uses a session cookie. For plain HTTP on localhost, allow a non-secure cookie in `docker-compose.override.yml`. Compose loads that file automatically, and it is gitignored.

```yaml
services:
  controlplane:
    environment:
      ALLOW_INSECURE_SESSION_COOKIE: "1"
```

Restart the control plane, then start the UI. You need Node.js 22.

```powershell
docker compose up -d controlplane
cd dashboard
npm install
npm run dev
```

Open `http://localhost:5173`. **Try it** cleans a sentence in the browser. That result is not signed and not stored. Sign in with an `admin` or `app` key to submit a real job. Vite proxies `/v1` and `/d` to `http://127.0.0.1:8081`. Use `ALLOW_INSECURE_SESSION_COOKIE` only on a local HTTP stack.

## Sentinel

Sentinel reads log lines, masks them with the tenant policy, and can report counters to the control plane.

```powershell
docker compose --profile sentinel up --build
```

That profile writes masked lines for a demo logger. Read them with:

```powershell
docker run --rm -v coldharbour_sentinel-logs:/logs busybox:1.37 cat /logs/app.masked.log
```

To run Sentinel yourself:

```powershell
$env:SENTINEL_API_KEY = "<sentinel key>"
go run ./cmd/sentinel run --in app.log --follow --out app.masked.log --control-plane http://127.0.0.1:8081 --node-id my-host
```

`go run ./cmd/sentinel run -h` lists the flags. `go run ./cmd/sentinel scan <path>` checks a file or directory for personal data and exits non-zero when it finds any. Add `--json` for a JSON report.

## HTTP API

Send header `X-API-Key`, or use the session cookie from `POST /v1/session/login`. A cookie request that changes state must also send the CSRF token returned by login. `GET /d/{token}` does not use a key.

| Role | Access |
| --- | --- |
| `admin` | Every route below, including policy and keys. |
| `app` | Jobs, delivery links, reports, policy reads, Sentinel node list, and the dashboard. |
| `sentinel` | `GET /v1/policy`, `POST /v1/jobs`, `POST /v1/sentinel/events`, and `GET /v1/sentinel/nodes`. No dashboard login. |

`coldharbour admin create-tenant` prints the first `admin` key. Create `app` and `sentinel` keys with `POST /v1/keys`.

| Method and path | Purpose |
| --- | --- |
| `POST /v1/session/login` | Body `{"apiKey":"..."}`. Sets the session cookie and returns a CSRF token. `admin` and `app` only. |
| `GET /v1/session` | Returns the CSRF token for the current session. |
| `POST /v1/session/logout` | Revokes the session and clears the cookie. |
| `POST /v1/jobs` | Queues one job. Body `{"input":"...","jobType":"redact","source":"cold-harbour"}`. `jobType` is `redact` or `mask` and defaults to `redact`. `source` is `cold-harbour` or `sentinel`. Returns `{"jobId","status":"QUEUED"}`. |
| `POST /v1/jobs/batch` | Queues up to 1,000 jobs. Body `{"items":["..."],"jobType":"redact"}`. Returns `{"batchId","count","jobIds"}`. |
| `GET /v1/jobs` | Lists the tenant's jobs, newest first. |
| `GET /v1/jobs/{id}` | Returns status. A completed job also has `result`, `signature`, and `signingKeyId`. Another tenant's job returns 404. |
| `POST /v1/jobs/{id}/delivery-links` | Creates a link to the result. Body `{"expiresAt":"<RFC3339>","maxViews":"1"}`. Expiry is at most 30 days away. `maxViews` is 1 to 100. The token is returned once. |
| `GET /d/{token}` | Returns the result for a valid delivery token. |
| `GET /v1/policy` | Returns the tenant policy and an `ETag`. Supports `If-None-Match`. |
| `PUT /v1/policy` | Admin only. Sets `detectors`, `mode` (`redact` or `partial`), `failPolicy` (`closed`, `inline`, or `open`), and `maxInlineBytes`. |
| `GET /v1/reports/compliance?from=&to=` | CSV with `dispatch_time`, `completion_time`, `final_state`, `checksum`, `signature_status`, `purge_timestamp`, and `source`. |
| `GET /v1/keys` | Admin only. Lists API keys. |
| `POST /v1/keys` | Admin only. Body `{"name":"...","role":"app"}`. `role` is `admin`, `app`, or `sentinel`. |
| `DELETE /v1/keys/{id}` | Admin only. Revokes a key. |
| `GET /v1/sentinel/nodes` | Lists Sentinel nodes and their counters. |
| `POST /v1/sentinel/events` | Sentinel only. Posts node counters. |
| `GET /v1/ws/events` | WebSocket stream of job and node events for the tenant. |

A `mask` job sends `input` as a JSON string, for example `{"document":{"name":"Jane","plan":"pro"},"fields":["name"]}`. Named fields become `[MASKED]`.

Policy detectors are `email`, `phone_us`, `phone_in`, `ssn`, `aadhaar`, and `pan`. The default policy uses `email`, `phone_us`, and `ssn`, mode `redact`, and fail policy `closed`. `sentinel scan` also reports `credit_card` and `ip`.

## Configuration

| Variable | Used by | Description |
| --- | --- | --- |
| `POSTGRES_DSN` | control plane, worker, `coldharbour`, `verify ledger` | Postgres connection string. |
| `REDIS_ADDR` | control plane, worker | Redis address. Default `127.0.0.1:6379`. |
| `REDIS_PASSWORD` | control plane, worker | Redis password. |
| `REDIS_TLS`, `REDIS_CA` | control plane, worker | Set `REDIS_TLS` to `1` and point `REDIS_CA` at the CA file to use TLS. |
| `VAULT_ADDR`, `VAULT_TOKEN` | control plane, worker | Vault address and token. Required. |
| `SIGNING_KEY` | worker | Base64 of a 64-byte Ed25519 private key. |
| `PORT` | control plane | Listen port. Default `8080`. Compose publishes `8081`. |
| `WS_ORIGIN_PATTERNS` | control plane | Comma-separated origins for login and WebSocket. Default `localhost:5173,127.0.0.1:5173`. |
| `ALLOW_INSECURE_SESSION_COOKIE` | control plane | `1` clears the `Secure` flag on the session cookie. Local HTTP only. |
| `CONSUMER` | worker | Redis consumer name. The `-consumer` flag overrides it. Default is the hostname. |
| `SENTINEL_API_KEY`, `SENTINEL_API_KEY_FILE` | Sentinel | Sentinel key, or a file that contains it. |

## Commands

| Command | Purpose |
| --- | --- |
| `go run ./cmd/controlplane` | HTTP API, migrations, sessions, and the WebSocket relay. |
| `go run ./cmd/worker -consumer <name>` | Job worker. Use a different consumer name for each process. |
| `go run ./cmd/sentinel run ...` | Mask a log stream. |
| `go run ./cmd/sentinel scan <path>` | Report personal data in a file or directory. |
| `go run ./cmd/coldharbour migrate` | Apply database migrations. |
| `go run ./cmd/coldharbour admin create-tenant --name <name>` | Create a tenant and print its admin key. |
| `go run ./cmd/coldharbour admin ensure-sentinel-key ...` | Create or reuse a Sentinel key file. |
| `go run ./cmd/verify ledger --tenant <id>` | Check one tenant's audit chain. |
| `go run ./cmd/verify output -h` | Check a signed job output. `verify receipt -h` checks a purge receipt. |

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md) for running the Go services from source and for the test commands. CI runs the Go tests against Postgres and Redis, the Sentinel load gate, gosec, Trivy, and the dashboard build.

## Security

Report vulnerabilities in private. See [SECURITY.md](SECURITY.md).

## License

[Apache License 2.0](LICENSE)
