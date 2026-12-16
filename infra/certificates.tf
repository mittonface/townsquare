# TLS certificates, validated by DNS. infra/README.md has both flows:
#
# - Cloudflare DNS automation (cloudflare_zone_id set) with site_enabled =
#   true: dns.tf creates the validation records, and one apply creates the
#   certificates, waits until they're issued and builds the site.
# - By hand (the fallback): with site_enabled = false an apply creates only
#   the certificates, and the deploy job prints their validation records. Add
#   them at the DNS provider, then set site_enabled = true in a pull request;
#   that apply waits until both certificates are issued and builds the site.
#
# Leave the validation records in place: ACM renews through them.

# CloudFront's certificate must live in us-east-1.
resource "aws_acm_certificate" "app" {
  provider = aws.us_east_1

  domain_name       = var.domain_name
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

# The ALB's certificate, for the hostname CloudFront connects to.
resource "aws_acm_certificate" "origin" {
  domain_name       = var.origin_domain_name
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

locals {
  # domain => record, for both certificates
  acm_validation_records = {
    for o in concat(
      tolist(aws_acm_certificate.app.domain_validation_options),
      tolist(aws_acm_certificate.origin.domain_validation_options),
    ) :
    o.domain_name => {
      type  = o.resource_record_type
      name  = o.resource_record_name
      value = o.resource_record_value
    }
  }
}

# Only once the records can exist: these wait until ACM sees them. 45
# minutes is plenty once they're in DNS (usually a few minutes); if they
# aren't, the apply fails rather than holding the deploy for hours.
resource "aws_acm_certificate_validation" "app" {
  count    = local.site_enabled ? 1 : 0
  provider = aws.us_east_1

  certificate_arn         = aws_acm_certificate.app.arn
  validation_record_fqdns = [for o in aws_acm_certificate.app.domain_validation_options : o.resource_record_name]

  timeouts {
    create = "45m"
  }

  depends_on = [cloudflare_dns_record.acm_validation]
}

resource "aws_acm_certificate_validation" "origin" {
  count = local.site_enabled ? 1 : 0

  certificate_arn         = aws_acm_certificate.origin.arn
  validation_record_fqdns = [for o in aws_acm_certificate.origin.domain_validation_options : o.resource_record_name]

  timeouts {
    create = "45m"
  }

  depends_on = [cloudflare_dns_record.acm_validation]
}
