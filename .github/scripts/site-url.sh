#!/usr/bin/env bash
# The site's address, for the Deploy and Power workflows' environment link,
# health check and smoke tests. Run in infra/, after terraform plan:
#
#   ../.github/scripts/site-url.sh tfplan
#
# Writes url=... to $GITHUB_OUTPUT: the SITE_URL repository variable if set,
# else https://<domain_name> as the plan has it (infra/terraform.tfvars).
# There is no default address: with neither, it fails, so a misconfigured
# fork never checks (or links to) another instance's site.
set -euo pipefail

plan=${1:?usage: site-url.sh PLANFILE}
url=${SITE_URL:-}
if [ -z "$url" ]; then
  domain=$(terraform show -json "$plan" | jq -r '.variables.domain_name.value // empty')
  if [ -n "$domain" ]; then
    url="https://$domain"
  fi
fi
if [ -z "$url" ]; then
  echo "::error title=No site URL::Set domain_name in infra/terraform.tfvars (or the SITE_URL repository variable)."
  exit 1
fi
url=${url%/}
echo "Site: $url"
echo "url=$url" >> "$GITHUB_OUTPUT"
