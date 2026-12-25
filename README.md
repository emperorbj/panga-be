# Panga

Panga checks APIs for common security mistakes, and tells the owners when it finds one. Register an API, prove that you own it, import its OpenAPI file, and panga scans it when you ask, every day or every week.

It only sends normal `GET` requests, slowly, and never tries to break anything.

## What it does

- **Proves ownership:** panga only scans a host after you put a code on it, at `/.well-known/panga-verification.txt`.
- **Scans safely:** at most 2 requests per second and 200 endpoints, one scan at a time per API.
- **Follows each problem:** a finding is new, fixed or back again, and every API has a score from 0 to 100.
- **Tells you:** by email about new critical and high findings, and in JSON, CSV or HTML reports.
- **Works in teams:** workspaces with owners, members and viewers, invitations, two-factor login and an audit log.

## What it looks for

| Rule                     | Severity | What it means                                | OWASP API Top 10                                     |
| ------------------------ | -------- | -------------------------------------------- | ---------------------------------------------------- |
| `AUTH_NOT_ENFORCED`      | CRITICAL | Answers without a login                      | API2:2023 Broken Authentication                      |
| `ANY_KEY_ACCEPTED`       | CRITICAL | Accepts a made-up key                        | API2:2023 Broken Authentication                      |
| `SECRET_EXPOSED`         | CRITICAL | Secret key in the response                   | API3:2023 Broken Object Property Level Authorization |
| `PASSWORD_EXPOSED`       | HIGH     | Password in the response                     | API3:2023 Broken Object Property Level Authorization |
| `TOKEN_EXPOSED`          | HIGH     | Login token in the response                  | API3:2023 Broken Object Property Level Authorization |
| `CORS_ANY_WEBSITE`       | HIGH     | Any website can read a logged-in user's data | API8:2023 Security Misconfiguration                  |
| `AUTH_CRASH`             | MEDIUM   | Crashes instead of refusing                  | API2:2023 Broken Authentication                      |
| `STACK_TRACE_EXPOSED`    | MEDIUM   | Code details in the response                 | API8:2023 Security Misconfiguration                  |
| `DATABASE_ERROR_EXPOSED` | MEDIUM   | Database error in the response               | API8:2023 Security Misconfiguration                  |
| `PERSONAL_DATA_PUBLIC`   | MEDIUM   | Personal data that anyone can read           | API3:2023 Broken Object Property Level Authorization |
| `PLAIN_HTTP`             | MEDIUM   | Also answers without encryption              | API8:2023 Security Misconfiguration                  |
| `NO_HSTS`                | LOW      | Browsers may use it without encryption       | API8:2023 Security Misconfiguration                  |
| `NO_NOSNIFF`             | LOW      | Browsers may guess the type of a response    | API8:2023 Security Misconfiguration                  |
| `SOFTWARE_SHOWN`         | LOW      | Shows which software it runs                 | API8:2023 Security Misconfiguration                  |
| `PERSONAL_DATA`          | INFO     | Personal data in the response                | API3:2023 Broken Object Property Level Authorization |
| `NO_RATE_LIMIT_HEADERS`  | INFO     | No sign of a rate limit                      | API4:2023 Unrestricted Resource Consumption          |

A score starts at 100. Each open finding takes off 25 (critical), 15 (high), 5 (medium) or 2 (low) points.

## How it works

```
you → API (NestJS) → Postgres
          └→ Redis queue → worker → the API being scanned
                              └→ email (Brevo)
```

The API answers right away and puts scans in a queue. A separate worker runs them, so a slow scan never slows down the API. See the [threat model](docs/threat-model.md) for how panga protects itself and others.

## Run it on your computer

You need Node.js 24 and Docker.

```bash
docker compose up -d
cp .env.example .env     # then fill in the empty values
npm install
npx prisma migrate deploy
npx prisma generate
npm run start:dev        # the API, on http://localhost:3000/docs
npm run start:worker     # the worker, in a second terminal
```

Panga refuses to scan private addresses such as `localhost`. To try a scan, put the panga demo API online. It's a separate project, with mistakes made on purpose.

## Test it

```bash
npm test                 # unit tests
npm run test:e2e         # needs Postgres and Redis, never sends real emails
npm run lint
npm run typecheck
```

## Deploy it

Every push to `main` that passes the tests is deployed to AWS by GitHub Actions. The servers are described in [infra/app.ts](infra/app.ts): the API and the worker on ECS Fargate, behind API Gateway. Postgres runs on Neon and Redis on Upstash.

## Use it responsibly

Only scan APIs that you own, or that you have written permission to test. Scanning someone else's API without permission may be a crime. Panga finds common mistakes, not every mistake, so a score of 100 doesn't prove that an API is safe.
