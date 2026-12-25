#!/usr/bin/env bash
# Deploys panga to AWS. GitHub runs this after the tests, and gives it the
# secret PRODUCTION_ENV, which looks like a .env file.
set -euo pipefail

# Prints one value from PRODUCTION_ENV, or stops if it isn't there.
setting() {
  local value
  value=$(sed -n "s/^$1=//p" <<< "${PRODUCTION_ENV//$'\r'/}" | tail -1)
  value=${value#\"}
  value=${value%\"}
  if [ -z "$value" ]; then
    echo "PRODUCTION_ENV has no $1" >&2
    exit 1
  fi
  echo "$value"
}

# The same names as in infra/app.ts.
names=(
  DATABASE_URL
  REDIS_URL
  JWT_SECRET
  TOTP_ENCRYPTION_KEY
  CREDENTIALS_ENCRYPTION_KEY
  BREVO_API_KEY
  BREVO_SENDER_EMAIL
  BREVO_SENDER_NAME
)

# Checks everything first, so we never stop halfway because of a typo.
for name in DIRECT_URL "${names[@]}"; do
  value=$(setting "$name")
  echo "::add-mask::$value" # GitHub hides it in the log
done

for name in "${names[@]}"; do
  value=$(setting "$name")
  aws ssm put-parameter --name "/panga/$name" --value "$value" \
    --type SecureString --overwrite > /dev/null
done

# Before the new code, so a migration must also work with the old code.
DIRECT_URL=$(setting DIRECT_URL) npx prisma migrate deploy

npx cdk deploy Panga --require-approval never
