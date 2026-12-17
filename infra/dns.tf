# Optional: every DNS record in Cloudflare, made by Terraform. On when
# cloudflare_zone_id is set (the CLOUDFLARE_ZONE_ID repository variable), with
# a token in cloudflare_api_token (infra/README.md, "Cloudflare DNS").
#
# Every record is DNS only (proxied = false, the grey cloud):
#   - ACM validation records must resolve to ACM's own targets: proxied
#     records are answered with Cloudflare's addresses, and validation (and
#     every renewal) fails.
#   - play: CloudFront is already the CDN and terminates TLS with the ACM
#     certificate. Proxying would put a second CDN in front of it, with its
#     own TLS, cache and WebSocket limits, and CloudFront's security headers
#     and Origin checks would see Cloudflare instead of the browser.
#   - play-origin: CloudFront must reach the ALB directly; the ALB admits only
#     CloudFront's address ranges.
#   - livekit, turn: WebRTC media and TURN go to LiveKit's own address, and
#     Cloudflare's proxy only carries HTTP(S).
#
# ttl = 1 is Cloudflare's "Auto".
#
# Cloudflare rejects comments over 100 characters (error 9313, after other
# records were already created); tests/phases.tftest.hcl checks the length.

locals {
  dns_automated = var.cloudflare_zone_id != ""

  # Static keys: the records themselves are only known once the certificates
  # exist, and for_each keys must be known at plan time. Each certificate
  # names one domain, so it has one record. Cloudflare takes names and
  # targets without the trailing dot ACM gives.
  cloudflare_validation_records = local.dns_automated ? {
    for key, cert in {
      app    = aws_acm_certificate.app
      origin = aws_acm_certificate.origin
    } :
    key => {
      domain = cert.domain_name
      name   = trimsuffix(tolist(cert.domain_validation_options)[0].resource_record_name, ".")
      value  = trimsuffix(tolist(cert.domain_validation_options)[0].resource_record_value, ".")
    }
  } : {}
}

resource "cloudflare_dns_record" "acm_validation" {
  for_each = local.cloudflare_validation_records

  zone_id = var.cloudflare_zone_id
  name    = each.value.name
  type    = "CNAME"
  content = each.value.value
  ttl     = 1
  proxied = false
  comment = "ACM validation, ${each.value.domain}. Terraform-managed; keep."
}

resource "cloudflare_dns_record" "app" {
  count = local.dns_automated && local.site_enabled ? 1 : 0

  zone_id = var.cloudflare_zone_id
  name    = var.domain_name
  type    = "CNAME"
  content = module.site[0].cloudfront_domain_name
  ttl     = 1
  proxied = false
  comment = "The site: CloudFront. Terraform-managed."
}

# Gone while power is off, with the ALB it points at.
resource "cloudflare_dns_record" "origin" {
  count = local.dns_automated && local.site_enabled && var.power != "off" ? 1 : 0

  zone_id = var.cloudflare_zone_id
  name    = var.origin_domain_name
  type    = "CNAME"
  content = module.site[0].alb_dns_name
  ttl     = 1
  proxied = false
  comment = "CloudFront's origin: the ALB. Terraform-managed."
}

# LiveKit (livekit_enabled): both names on its Elastic IP. Kept in every
# power mode, like the address, so power on changes no DNS.
resource "cloudflare_dns_record" "livekit" {
  for_each = local.dns_automated && local.site_enabled && var.livekit_enabled ? {
    livekit = { name = var.livekit_domain_name, comment = "LiveKit signalling (voice). Terraform-managed." }
    turn    = { name = var.turn_domain_name, comment = "LiveKit TURN/TLS (voice). Terraform-managed." }
  } : {}

  zone_id = var.cloudflare_zone_id
  name    = each.value.name
  type    = "A"
  content = module.site[0].livekit.public_ip
  ttl     = 1
  proxied = false
  comment = each.value.comment
}
