# `terraform test` (no AWS or Cloudflare access: every provider is mocked).
# Checks what each phase creates. Run from infra/:
#   terraform init -backend=false && terraform test

mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "009960124252"
    }
  }
  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }
  mock_data "aws_availability_zones" {
    defaults = {
      names = ["ca-central-1a", "ca-central-1b", "ca-central-1d"]
    }
  }
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{}"
    }
  }
  mock_resource "aws_acm_certificate" {
    defaults = {
      arn = "arn:aws:acm:us-east-1:009960124252:certificate/mock"
    }
  }
}

mock_provider "aws" {
  alias = "us_east_1"
  mock_resource "aws_acm_certificate" {
    defaults = {
      arn = "arn:aws:acm:us-east-1:009960124252:certificate/mock"
    }
  }
}

mock_provider "random" {}
mock_provider "cloudflare" {}

# Hermetic: file-level values beat TF_VAR_* from the environment (CI sets the
# Cloudflare and power ones), so no run depends on where it executes. Runs
# override them.
variables {
  site_enabled                   = false
  cloudflare_zone_id             = ""
  cloudflare_api_token           = ""
  power                          = "on"
  db_final_snapshot_identifier   = ""
  db_restore_snapshot_identifier = ""
  server_task_definition         = ""
  livekit_enabled                = false
}

run "phase_1_only_certificates" {
  command = plan

  variables {
    site_enabled       = false
    cloudflare_zone_id = ""
  }

  assert {
    condition     = length(module.site) == 0
    error_message = "Phase 1 must not create the site."
  }

  assert {
    condition     = length(aws_acm_certificate_validation.app) == 0 && length(aws_acm_certificate_validation.origin) == 0
    error_message = "Phase 1 must not wait for validation: the records aren't in DNS yet."
  }

  assert {
    condition     = length(cloudflare_dns_record.app) == 0 && length(cloudflare_dns_record.origin) == 0
    error_message = "No Cloudflare records without a zone."
  }

  assert {
    condition     = output.deploy == null && output.dns_records == null
    error_message = "Nothing to deploy to in phase 1."
  }
}

run "phase_2_the_site" {
  command = plan

  variables {
    site_enabled       = true
    cloudflare_zone_id = ""
  }

  assert {
    condition     = length(module.site) == 1
    error_message = "Phase 2 creates the site."
  }

  assert {
    condition     = length(aws_acm_certificate_validation.app) == 1 && length(aws_acm_certificate_validation.origin) == 1
    error_message = "Phase 2 waits for both certificates."
  }

  assert {
    condition     = length(cloudflare_dns_record.app) == 0
    error_message = "No Cloudflare records without a zone."
  }

  assert {
    condition     = module.site[0].ecs_container == "server"
    error_message = "The deploy workflow expects the server container."
  }
}

run "cloudflare_without_the_site" {
  command = plan

  variables {
    site_enabled       = false
    cloudflare_zone_id = "0123456789abcdef0123456789abcdef"
  }

  assert {
    condition     = length(module.site) == 0
    error_message = "Only site_enabled creates the site, never the Cloudflare variables alone."
  }

  assert {
    condition     = output.dns_automated
    error_message = "A zone ID turns DNS automation on."
  }

  assert {
    condition     = length(cloudflare_dns_record.acm_validation) == 2
    error_message = "Both certificates' validation records go to Cloudflare."
  }

  assert {
    condition     = alltrue([for r in cloudflare_dns_record.acm_validation : r.proxied == false && r.ttl == 1])
    error_message = "Validation records must be DNS only (a proxied record fails validation), TTL auto."
  }
}

run "cloudflare_with_the_site" {
  command = plan

  variables {
    site_enabled       = true
    cloudflare_zone_id = "0123456789abcdef0123456789abcdef"
  }

  assert {
    condition     = length(cloudflare_dns_record.app) == 1 && length(cloudflare_dns_record.origin) == 1
    error_message = "Cloudflare gets the play and play-origin CNAMEs."
  }

  assert {
    condition     = cloudflare_dns_record.app[0].proxied == false && cloudflare_dns_record.origin[0].proxied == false
    error_message = "Records must be DNS only (proxied breaks ACM validation and double-CDNs CloudFront)."
  }

  assert {
    condition     = cloudflare_dns_record.app[0].name == "play.ottawaplaysbotc.com" && cloudflare_dns_record.app[0].ttl == 1
    error_message = "The site record is play.ottawaplaysbotc.com, TTL auto."
  }

  assert {
    condition     = length(cloudflare_dns_record.app[0].comment) <= 100 && length(cloudflare_dns_record.origin[0].comment) <= 100
    error_message = "Cloudflare rejects record comments over 100 characters (error 9313)."
  }
}

# A mocked apply of the certificates and their records, so the values known
# only after apply are exercised too. (Without the site: mocked ARNs aren't
# valid ARNs, which the site's resources check.)
run "cloudflare_apply_values" {
  command = apply

  variables {
    site_enabled       = false
    cloudflare_zone_id = "0123456789abcdef0123456789abcdef"
  }

  override_resource {
    target = aws_acm_certificate.origin
    values = {
      domain_name = "play-origin.ottawaplaysbotc.com"
      domain_validation_options = [{
        domain_name           = "play-origin.ottawaplaysbotc.com"
        resource_record_name  = "_abc.play-origin.ottawaplaysbotc.com."
        resource_record_type  = "CNAME"
        resource_record_value = "_def.xyz.acm-validations.aws."
      }]
    }
  }

  override_resource {
    target = aws_acm_certificate.app
    values = {
      domain_name = "play.ottawaplaysbotc.com"
      domain_validation_options = [{
        domain_name           = "play.ottawaplaysbotc.com"
        resource_record_name  = "_123.play.ottawaplaysbotc.com."
        resource_record_type  = "CNAME"
        resource_record_value = "_456.xyz.acm-validations.aws."
      }]
    }
  }

  assert {
    condition     = cloudflare_dns_record.acm_validation["origin"].name == "_abc.play-origin.ottawaplaysbotc.com"
    error_message = "The trailing dot is dropped for Cloudflare."
  }

  assert {
    condition     = cloudflare_dns_record.acm_validation["app"].content == "_456.xyz.acm-validations.aws"
    error_message = "The target is ACM's, without the trailing dot."
  }

  assert {
    condition     = alltrue([for r in cloudflare_dns_record.acm_validation : length(r.comment) <= 100])
    error_message = "Cloudflare rejects record comments over 100 characters (error 9313)."
  }

  assert {
    condition     = output.acm_validation_records["play.ottawaplaysbotc.com"].name == "_123.play.ottawaplaysbotc.com."
    error_message = "The output keeps ACM's record as given, for adding by hand."
  }

  assert {
    condition     = output.deploy == null && output.site_enabled == false
    error_message = "No site, nothing to deploy."
  }
}
