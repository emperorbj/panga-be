# PRD: API Security & Vulnerability Monitoring Platform

**Level:** Advanced | **Est. duration:** 6–8 weeks | **Status:** Draft v1

## 1. Overview
A platform where developers register their APIs (via OpenAPI spec or manually) and get continuous, **non-destructive** monitoring: uptime, latency, auth configuration checks, rate-limit behavior, sensitive-data exposure in responses, security header issues, with severity-rated findings, scan history and notifications.

## 2. Problem Statement
Small teams ship APIs without ongoing security checks. Misconfigured auth, missing rate limits and leaked secrets or PII in responses often go unnoticed until exploited.

## 3. Goals / Non-Goals
**Goals**
- Demonstrate scheduled jobs, HTTP client engineering, security knowledge and data aggregation.
- Produce actionable, severity-ranked findings with remediation advice.
- Safe-by-design scanning (ownership verification, rate caps).

**Non-Goals**
- Exploit tooling, fuzzing for RCE/SQLi payloads, brute-forcing or DoS-style load testing.
- Scanning targets the user does not own.

## 4. Personas
| Persona | Need |
|---|---|
| API developer | Register API, view findings, fix issues |
| Team lead | See trends, scores, scan history |
| Security reviewer | Filter by severity, export reports |

## 5. Functional Requirements
### 5.1 Accounts & Safety
- FR-1 (P0) Register/login, teams/workspaces.
- FR-2 (P0) **Domain ownership verification** before any scan (DNS TXT record or `/.well-known/<token>` file).
- FR-3 (P0) **SSRF protection** for the scanner itself: block private/loopback/link-local/metadata IP ranges, re-check after DNS resolution and redirects.
- FR-4 (P0) Scan limits: max requests per scan, per-second cap, timeouts, allowed schedule intervals.

### 5.2 API Registration & Discovery
- FR-5 (P0) Register API: name, base URL, environment, optional auth config (stored encrypted).
- FR-6 (P0) Import OpenAPI 2/3 (URL or file upload); parse endpoints, methods, parameters, security schemes.
- FR-7 (P1) Endpoint inventory with change detection between spec versions (new/removed endpoints).
- FR-8 (P1) Safe-method-only default (GET/HEAD/OPTIONS); mutating methods opt-in.

### 5.3 Monitoring & Checks
- FR-9 (P0) Scheduled health checks (status, latency, availability, TLS validity/expiry).
- FR-10 (P0) Authentication checks:
  - Endpoints that spec marks as secured but respond 200 without credentials.
  - Missing/invalid token handling returns 401/403, not 200/500.
  - Auth over HTTP instead of HTTPS.
- FR-11 (P0) Sensitive-data exposure detection in responses: emails, phone numbers, JWTs, API keys (AWS/GitHub/Stripe patterns), private-key blocks, password/hash fields, stack traces. Matches are **masked** before storage.
- FR-12 (P1) Rate-limit detection: send a small, capped burst; check for 429 and `RateLimit-*`/`Retry-After` headers; flag absence.
- FR-13 (P1) Security headers: HSTS, CSP, X-Content-Type-Options, CORS misconfig (wildcard with credentials), server/version disclosure.
- FR-14 (P1) Verbose error detection (stack traces, SQL errors, debug mode).
- FR-15 (P2) Response-time anomaly detection (rolling baseline).

### 5.4 Findings & Reporting
- FR-16 (P0) Finding model: rule ID, severity (`INFO/LOW/MEDIUM/HIGH/CRITICAL`), endpoint, evidence (masked), remediation, OWASP API Top 10 mapping.
- FR-17 (P0) Finding lifecycle: `OPEN → ACKNOWLEDGED → FIXED | ACCEPTED_RISK`; auto-reopen on regression, auto-resolve when no longer detected.
- FR-18 (P0) Deduplicate findings across scans (fingerprint = rule + endpoint + evidence hash).
- FR-19 (P0) Scan history with diff ("2 new, 1 fixed").
- FR-20 (P1) Security score per API; trend over time.
- FR-21 (P1) Export report (JSON, CSV, simple HTML/PDF).

### 5.5 Notifications
- FR-22 (P0) Notify on new HIGH/CRITICAL findings (email via free tier provider).
- FR-23 (P1) Webhook and Slack/Discord webhook channels; per-API notification rules; daily digest.

## 6. Non-Functional Requirements
- **Security:** encrypt stored credentials (AES-GCM, key in env), audit trail of scans and config changes, least privilege.
- **Reliability:** scans isolated per job; one failing target never blocks others.
- **Pluggability:** each check is a rule class with `id`, `severity`, `run(context)` so new rules are easy to add.
- **Performance:** scan of 50 endpoints completes in < 2 min under rate caps.

## 7. Architecture
```
Dashboard/API (FastAPI) ─► PostgreSQL
        │
        └─► Redis ─► Celery Beat (schedules) ─► Celery Workers
                                 │
                     Scanner engine: HTTP client (httpx, async)
                       ├─ SSRF guard
                       ├─ Rule registry (auth, exposure, headers, rate-limit, TLS)
                       └─ Findings processor (dedupe, lifecycle, scoring)
                                 │
                          Notifier (email / webhook)
```

## 8. Data Model (core tables)
- `users`, `workspaces`, `memberships`
- `apis` (base_url, environment, verified_at, auth_config_encrypted, schedule)
- `api_endpoints` (api_id, method, path, security_required, spec_hash, active)
- `scans` (api_id, status, started_at, finished_at, requests_made, summary JSONB)
- `scan_results` (scan_id, endpoint_id, status_code, latency_ms, tls_info)
- `findings` (api_id, rule_id, severity, fingerprint, status, first_seen, last_seen, evidence_masked, remediation)
- `notification_channels`, `notification_events`
- `audit_logs`

## 9. API Surface (summary)
| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/apis` | Register API |
| POST | `/apis/{id}/verify` | Domain verification |
| POST | `/apis/{id}/openapi` | Import spec |
| GET | `/apis/{id}/endpoints` | Inventory |
| POST | `/apis/{id}/scans` | Run scan now |
| GET | `/apis/{id}/scans` | History |
| GET | `/findings` | Filter by severity/status/API |
| PATCH | `/findings/{id}` | Update status |
| GET | `/apis/{id}/score` | Score and trend |
| POST | `/notification-channels` | Configure alerts |

## 10. Free-Tier Stack
| Concern | Service | Notes |
|---|---|---|
| API | FastAPI + SQLAlchemy | |
| HTTP client | httpx (async) | |
| DB | **Neon** / **Supabase** Postgres (free) | |
| Queue/scheduler | **Upstash Redis** (free) + Celery + Celery Beat, **or** APScheduler / GitHub Actions cron as a no-Redis alternative | Celery Beat polling can burn Redis quota; tune it |
| Email | **Resend** / **Brevo** free tier | |
| Hosting | **Render** / **Koyeb** free service | |
| Demo targets | **Self-hosted intentionally vulnerable APIs** (e.g., crAPI, VAmPI, your own `vulnerable-demo-api`) run via Docker locally | Never scan third-party sites |
| CI | GitHub Actions (tests, lint, `bandit`, `pip-audit`) | |

> Verify current free limits before deploying.

## 11. Milestones
1. **Wk 1** Auth, workspaces, API registration, domain verification.
2. **Wk 2** OpenAPI import + endpoint inventory; SSRF-safe HTTP client.
3. **Wk 3** Scan engine + rule registry; health/latency/TLS checks.
4. **Wk 4** Auth and sensitive-data exposure rules.
5. **Wk 5** Findings lifecycle, dedupe, scan diff, scoring.
6. **Wk 6** Rate-limit + header rules; scheduling via Celery Beat.
7. **Wk 7** Notifications, report export, audit logs.
8. **Wk 8** Build a vulnerable demo API, test, docs, deploy.

## 12. Testing Strategy
- Unit: each rule against fixture responses (positive and negative cases), masking function, fingerprinting.
- Integration: scan the bundled vulnerable demo API; assert expected findings and zero false positives on a hardened version.
- Security tests for the platform itself: SSRF attempts (`127.0.0.1`, `169.254.169.254`, DNS rebinding, redirect to internal IP) must be blocked.
- Scheduling test: missed/overlapping scans handled.

## 13. Success Metrics
- Demo vulnerable API yields all seeded issues (target ≥90% detection, documented).
- 0 unmasked secrets in DB (test asserts this).
- SSRF test suite passes.
- New-issue notification delivered within one scan cycle.

## 14. Risks
| Risk | Mitigation |
|---|---|
| Legal/ethical misuse | Mandatory ownership verification, safe-method defaults, caps, ToS notice in README |
| Platform becomes SSRF vector | Strict IP validation after DNS + redirect handling |
| False positives | Evidence display, "accepted risk" status, rule tuning |
| Free-tier Redis quota from Beat | Lengthen schedule granularity or use APScheduler |

## 15. Portfolio Checklist
- [ ] Threat model of your own platform (short doc)
- [ ] Rule catalogue table (ID, severity, OWASP mapping)
- [ ] Demo vulnerable API + sample report screenshots
- [ ] GitHub Action running tests + `bandit`/`pip-audit`
- [ ] Responsible-use disclaimer
