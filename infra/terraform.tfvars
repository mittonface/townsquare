# Committed settings for production, applied by the deploy workflow.
# Change them through a pull request into main: its plan comment shows the
# effect, and the merge applies it. infra/README.md.

# Phase 1 (false): only the two ACM certificates, so their DNS validation
# records can be added by hand. Phase 2 (true): after those records are in
# DNS, the whole site. Not needed with Cloudflare DNS automation
# (CLOUDFLARE_ZONE_ID), which does both in one apply.
site_enabled = false
