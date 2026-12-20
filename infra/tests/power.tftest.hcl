# `terraform test` for power modes at the root: the switch's validation and
# the play-origin record. Every provider is mocked. Run from infra/:
#   terraform init -backend=false && terraform test

mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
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
      arn = "arn:aws:acm:us-east-1:123456789012:certificate/mock"
    }
  }
}

mock_provider "aws" {
  alias = "us_east_1"
  mock_resource "aws_acm_certificate" {
    defaults = {
      arn = "arn:aws:acm:us-east-1:123456789012:certificate/mock"
    }
  }
}

mock_provider "random" {}
mock_provider "cloudflare" {}

# Hermetic: file-level values beat TF_VAR_* from the environment (the
# workflows set the Cloudflare ones and the power ones).
variables {
  # an instance of its own: Terraform also loads infra/terraform.tfvars here,
  # and these override it, so no test depends on production's values
  region                         = "ca-central-1"
  domain_name                    = "play.example.org"
  origin_domain_name             = "play-origin.example.org"
  livekit_domain_name            = "livekit.example.org"
  turn_domain_name               = "turn.example.org"
  github_repository              = "example-org/townsquare"
  github_oidc_subject_prefix     = "repo:example-org@1000001/townsquare@2000002"
  site_enabled                   = true
  cloudflare_zone_id             = "0123456789abcdef0123456789abcdef"
  cloudflare_api_token           = ""
  power                          = "on"
  db_final_snapshot_identifier   = ""
  db_restore_snapshot_identifier = ""
  server_task_definition         = ""
  livekit_enabled                = false
}

run "on_by_default" {
  command = plan

  assert {
    condition     = output.power.mode == "on" && output.power.db_instance_identifier == "townsquare-production"
    error_message = "Power is on unless the workflow says otherwise."
  }

  assert {
    condition     = length(cloudflare_dns_record.origin) == 1 && length(cloudflare_dns_record.app) == 1
    error_message = "on: play and play-origin records."
  }
}

run "idle_drops_the_origin_record" {
  command = plan

  variables {
    power = "idle"
  }

  assert {
    condition     = length(cloudflare_dns_record.origin) == 0 && length(cloudflare_dns_record.app) == 1
    error_message = "idle has no ALB (#172), so no play-origin record; play stays."
  }

  assert {
    condition     = !contains(keys(output.dns_records), "play-origin.example.org")
    error_message = "idle: the DNS records to add don't include play-origin."
  }
}

run "off_drops_the_origin_record" {
  command = plan

  variables {
    power                        = "off"
    db_final_snapshot_identifier = "townsquare-production-power-off-20261216-153000"
  }

  assert {
    condition     = length(cloudflare_dns_record.origin) == 0 && length(cloudflare_dns_record.app) == 1
    error_message = "off: play-origin goes with the ALB; play (CloudFront) stays."
  }

  assert {
    condition     = !contains(keys(output.dns_records), "play-origin.example.org") && contains(keys(output.dns_records), "play.example.org")
    error_message = "off: no play-origin record to add by hand either."
  }

  assert {
    condition     = length(module.site) == 1 && output.deploy != null
    error_message = "off keeps the site (CloudFront, S3, ECR...)."
  }
}

# Never delete the database without naming its final snapshot.
run "off_needs_a_snapshot_name" {
  command = plan

  variables {
    power                        = "off"
    db_final_snapshot_identifier = ""
  }

  expect_failures = [var.db_final_snapshot_identifier]
}

run "snapshot_names_are_checked" {
  command = plan

  variables {
    power                        = "off"
    db_final_snapshot_identifier = "townsquare-production-power-off-"
  }

  expect_failures = [var.db_final_snapshot_identifier]
}

run "only_three_modes" {
  command = plan

  variables {
    power = "standby"
  }

  expect_failures = [var.power]
}
