# Committed settings for production, applied by the deploy workflow.
# Change them through a pull request: its plan comment (on the release PR
# into main) shows the effect, and the merge applies it. infra/README.md.

# false: only the two ACM certificates, so their DNS validation records can
# be added by hand (phase 1). true: the whole site, once those records are in
# DNS (phase 2). With Cloudflare DNS automation (CLOUDFLARE_ZONE_ID), set it
# to true straight away: one apply creates the records and the site.
# Setting it back to false destroys the site.
site_enabled = true

# Self-hosted LiveKit for voice chat (infra/README.md, "Voice (LiveKit)").
# true: the instance (while power is on), its Elastic IP, certificates, DNS
# records and secrets, and the game server gets LIVEKIT_*. false: no LiveKit
# at all (its address and certificates are destroyed too), and the app hides
# voice. Check the release PR's plan when changing it.
livekit_enabled = true
