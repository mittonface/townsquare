# TLS certificates, validated by DNS records added by hand at the DNS
# provider (not Route 53). infra/README.md, steps 3 and 4:
#
#   1. terraform apply -target=aws_acm_certificate.app -target=aws_acm_certificate.origin
#   2. terraform output acm_validation_records   -> add those CNAMEs
#   3. terraform apply                            -> waits until both are issued
#
# Leave the validation CNAMEs in place: ACM renews through them.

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

resource "aws_acm_certificate_validation" "app" {
  provider = aws.us_east_1

  certificate_arn         = aws_acm_certificate.app.arn
  validation_record_fqdns = [for o in aws_acm_certificate.app.domain_validation_options : o.resource_record_name]

  timeouts {
    create = "2h"
  }
}

resource "aws_acm_certificate_validation" "origin" {
  certificate_arn         = aws_acm_certificate.origin.arn
  validation_record_fqdns = [for o in aws_acm_certificate.origin.domain_validation_options : o.resource_record_name]

  timeouts {
    create = "2h"
  }
}
