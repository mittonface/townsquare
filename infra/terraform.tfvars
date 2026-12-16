# Committed settings for production, applied by the deploy workflow.
# Change them through a pull request: its plan comment (on the release PR
# into main) shows the effect, and the merge applies it. infra/README.md.

# false: only the two ACM certificates, so their DNS validation records can
# be added by hand (phase 1). true: the whole site, once those records are in
# DNS (phase 2). With Cloudflare DNS automation (CLOUDFLARE_ZONE_ID), set it
# to true straight away: one apply creates the records and the site.
# Setting it back to false destroys the site.
site_enabled = false
