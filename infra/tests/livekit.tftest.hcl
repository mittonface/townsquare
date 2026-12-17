# `terraform test` for LiveKit at the root (infra/README.md, "Voice
# (LiveKit)"): the switch, its DNS records and outputs in every power mode.
# Every provider is mocked. Run from infra/:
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
  mock_data "aws_ssm_parameter" {
    defaults = {
      insecure_value = "ami-0123456789abcdef0"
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

# Hermetic: file-level values beat TF_VAR_* from the environment (the
# workflows set the Cloudflare ones and the power ones).
variables {
  site_enabled                   = true
  cloudflare_zone_id             = "0123456789abcdef0123456789abcdef"
  cloudflare_api_token           = ""
  power                          = "on"
  db_final_snapshot_identifier   = ""
  db_restore_snapshot_identifier = ""
  server_task_definition         = ""
  livekit_enabled                = true
}

run "disabled_no_records_no_output" {
  command = plan

  variables {
    livekit_enabled = false
  }

  assert {
    condition     = length(cloudflare_dns_record.livekit) == 0 && output.livekit == null
    error_message = "livekit_enabled = false: no LiveKit records, no livekit output."
  }

  assert {
    condition     = length(module.site[0].server_livekit_variables) == 0
    error_message = "livekit_enabled = false: the game server gets no LIVEKIT_* (voice stays hidden)."
  }

  assert {
    condition     = !contains(keys(output.dns_records), "livekit.ottawaplaysbotc.com")
    error_message = "No LiveKit records to add by hand either."
  }
}

# This pull request ships LiveKit switched off: merging and releasing it
# changes nothing until a reviewed PR sets livekit_enabled = true.
run "the_committed_value_is_off" {
  command = plan

  assert {
    condition     = output.site_enabled && can(regex("(?m)^livekit_enabled = false$", file("terraform.tfvars")))
    error_message = "terraform.tfvars sets livekit_enabled = false. (Update this test in the PR that turns LiveKit on.)"
  }
}

run "on_records_and_output" {
  command = plan

  assert {
    condition     = toset(keys(cloudflare_dns_record.livekit)) == toset(["livekit", "turn"])
    error_message = "Cloudflare gets livekit and turn records."
  }

  assert {
    condition = alltrue([
      for r in cloudflare_dns_record.livekit : r.type == "A" && r.proxied == false && r.ttl == 1 && length(r.comment) <= 100
    ])
    error_message = "LiveKit records are A records, DNS only (grey cloud), TTL auto, comments within Cloudflare's 100 characters."
  }

  assert {
    condition     = cloudflare_dns_record.livekit["livekit"].name == "livekit.ottawaplaysbotc.com" && cloudflare_dns_record.livekit["turn"].name == "turn.ottawaplaysbotc.com"
    error_message = "The names are livekit. and turn.ottawaplaysbotc.com."
  }

  assert {
    condition     = output.livekit.running && output.livekit.url == "wss://livekit.ottawaplaysbotc.com" && output.livekit.health_url == "https://livekit.ottawaplaysbotc.com/" && output.livekit.ecs_service == "livekit"
    error_message = "The workflows get LiveKit's URL, health check and service while it runs."
  }

  assert {
    condition     = output.dns_records["livekit.ottawaplaysbotc.com"].type == "A" && output.dns_records["turn.ottawaplaysbotc.com"].type == "A"
    error_message = "dns_records lists both A records, for adding by hand without Cloudflare."
  }

  assert {
    condition     = length(module.site[0].server_livekit_variables) == 3
    error_message = "The game server gets LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET."
  }
}

run "idle_keeps_the_records" {
  command = plan

  variables {
    power = "idle"
  }

  assert {
    condition     = length(cloudflare_dns_record.livekit) == 2 && !output.livekit.running
    error_message = "idle: LiveKit is down, but its records (and address) stay, so on changes no DNS."
  }
}

run "off_keeps_the_records" {
  command = plan

  variables {
    power                        = "off"
    db_final_snapshot_identifier = "townsquare-production-power-off-20261216-153000"
  }

  assert {
    condition     = length(cloudflare_dns_record.livekit) == 2 && !output.livekit.running
    error_message = "off: LiveKit is down, but its records (and address) stay."
  }

  assert {
    condition     = contains(keys(output.dns_records), "livekit.ottawaplaysbotc.com") && contains(keys(output.dns_records), "turn.ottawaplaysbotc.com")
    error_message = "off still lists the LiveKit records."
  }
}

run "without_cloudflare" {
  command = plan

  variables {
    cloudflare_zone_id = ""
  }

  assert {
    condition     = length(cloudflare_dns_record.livekit) == 0 && output.livekit != null
    error_message = "Without a zone, LiveKit still exists; its records are added by hand (dns_records)."
  }
}
