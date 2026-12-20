# Committed settings for production (this repository's instance), applied by
# the deploy workflow. Terraform loads this file on its own in infra/, so
# every workflow (plan, deploy, power) gets these values without flags.
# Change them through a pull request: its plan comment (on the release PR
# into main) shows the effect, and the merge applies it. infra/README.md.
#
# Running your own copy? Replace this whole file with your values, starting
# from fork.tfvars.example. Nothing in variables.tf defaults to this
# instance, so a value you forget fails the plan instead of naming our site.

# Where it runs, and its names (infra/variables.tf).
region                     = "ca-central-1"
domain_name                = "play.ottawaplaysbotc.com"
origin_domain_name         = "play-origin.ottawaplaysbotc.com"
livekit_domain_name        = "livekit.ottawaplaysbotc.com"
turn_domain_name           = "turn.ottawaplaysbotc.com"
github_repository          = "mittonface/townsquare"
github_oidc_subject_prefix = "repo:mittonface@5082908/townsquare@1499348838"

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
