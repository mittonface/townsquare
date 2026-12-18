# `terraform test` for #170: no secret value in the Terraform state or the
# plan (site/database.tf, site/livekit.tf; infra/README.md, "Security
# model"). The database password, METRICS_TOKEN and the LiveKit API secret
# are ephemeral and reach RDS and Secrets Manager through write-only
# arguments. Only the origin-verify header stays in the state (CloudFront and
# the ALB rule need it as a plain value). Every provider is mocked. Run from
# infra/:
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
  # values the provider checks when they're passed on (the apply below)
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::009960124252:role/mock"
    }
  }
  mock_resource "aws_lb" {
    defaults = {
      arn = "arn:aws:elasticloadbalancing:ca-central-1:009960124252:loadbalancer/app/mock/0123456789abcdef"
    }
  }
  mock_resource "aws_lb_listener" {
    defaults = {
      arn = "arn:aws:elasticloadbalancing:ca-central-1:009960124252:listener/app/mock/0123456789abcdef/0123456789abcdef"
    }
  }
  mock_resource "aws_lb_target_group" {
    defaults = {
      arn = "arn:aws:elasticloadbalancing:ca-central-1:009960124252:targetgroup/mock/0123456789abcdef"
    }
  }
  mock_resource "aws_cloudfront_function" {
    defaults = {
      arn = "arn:aws:cloudfront::009960124252:function/mock"
    }
  }
  mock_resource "aws_eip" {
    defaults = {
      public_ip = "203.0.113.10"
    }
  }
}

mock_provider "random" {}

# As infra/main.tf passes them (defaults of infra/variables.tf), with voice on.
variables {
  region                         = "ca-central-1"
  environment                    = "production"
  domain_name                    = "play.ottawaplaysbotc.com"
  origin_domain_name             = "play-origin.ottawaplaysbotc.com"
  github_repository              = "mittonface/townsquare"
  github_oidc_subject_prefix     = "repo:mittonface@5082908/townsquare@1499348838"
  github_deploy_branch           = "main"
  vpc_cidr                       = "10.40.0.0/16"
  server_cpu                     = 256
  server_memory                  = 1024
  server_desired_count           = 1
  server_log_level               = "info"
  db_instance_class              = "db.t4g.micro"
  db_allocated_storage           = 20
  db_max_allocated_storage       = 50
  db_backup_retention_days       = 7
  log_retention_days             = 30
  deletion_protection            = true
  cloudfront_price_class         = "PriceClass_100"
  app_certificate_arn            = "arn:aws:acm:us-east-1:009960124252:certificate/00000000-0000-0000-0000-000000000001"
  origin_certificate_arn         = "arn:aws:acm:ca-central-1:009960124252:certificate/00000000-0000-0000-0000-000000000002"
  github_oidc_provider_arn       = "arn:aws:iam::009960124252:oidc-provider/token.actions.githubusercontent.com"
  permissions_boundary_arn       = "arn:aws:iam::009960124252:policy/townsquare-workload-boundary"
  power                          = "on"
  db_final_snapshot_identifier   = ""
  db_restore_snapshot_identifier = ""
  server_task_definition         = ""
  livekit_enabled                = true
  livekit_domain_name            = "livekit.ottawaplaysbotc.com"
  turn_domain_name               = "turn.ottawaplaysbotc.com"
  livekit_instance_type          = "c7g.large"
}

# apply (mocked), so the assertions read the state as it would be stored
run "no_secrets_in_state" {
  command = apply

  module {
    source = "./site"
  }

  assert {
    condition     = aws_db_instance.main[0].password == null && aws_db_instance.main[0].password_wo == null && aws_db_instance.main[0].password_wo_version == 1
    error_message = "The database password is write-only (password_wo), never in the state."
  }

  assert {
    condition = alltrue([
      aws_secretsmanager_secret_version.database_url[0].secret_string == null,
      aws_secretsmanager_secret_version.database_url[0].secret_string_wo == null,
      aws_secretsmanager_secret_version.database_url[0].secret_string_wo_version == 1,
    ])
    error_message = "DATABASE_URL is written write-only, never in the state."
  }

  assert {
    condition     = aws_secretsmanager_secret_version.metrics_token.secret_string == null && aws_secretsmanager_secret_version.metrics_token.secret_string_wo_version == 1
    error_message = "METRICS_TOKEN is written write-only, never in the state."
  }

  assert {
    condition     = aws_secretsmanager_secret_version.livekit[0].secret_string == null && aws_secretsmanager_secret_version.livekit[0].secret_string_wo_version == 1
    error_message = "The LiveKit API secret is written write-only, never in the state."
  }

  assert {
    condition     = aws_secretsmanager_secret_version.sandbox_accounts.secret_string == null && aws_secretsmanager_secret_version.sandbox_accounts.secret_string_wo == null
    error_message = "SANDBOX_ACCOUNTS is written write-only, never in the state."
  }

  # a new API secret (a new secret version) must roll LiveKit, which reads
  # LIVEKIT_KEYS only when its task starts
  assert {
    condition = contains(
      [for e in jsondecode(aws_ecs_task_definition.livekit[0].container_definitions)[0].environment : e.value if e.name == "LIVEKIT_KEYS_VERSION"],
      aws_secretsmanager_secret_version.livekit[0].version_id,
    )
    error_message = "LiveKit's task definition carries the secret's version id, so a new API secret rolls it."
  }

  # The game server reads its secrets by ARN (the current version), so a new
  # value needs no new ARN: ecs-roll.sh copies the newest revision as is.
  assert {
    condition = alltrue([
      contains([for s in jsondecode(aws_ecs_task_definition.server.container_definitions)[0].secrets : s.valueFrom], aws_secretsmanager_secret.database_url.arn),
      contains([for s in jsondecode(aws_ecs_task_definition.server.container_definitions)[0].secrets : s.valueFrom], aws_secretsmanager_secret.metrics_token.arn),
      contains([for s in jsondecode(aws_ecs_task_definition.server.container_definitions)[0].secrets : s.valueFrom], aws_secretsmanager_secret.sandbox_accounts.arn),
    ])
    error_message = "The task reads DATABASE_URL, METRICS_TOKEN and SANDBOX_ACCOUNTS from the secrets themselves (no version in the ARN)."
  }
}

# Power coming back on: the restored instance gets a new password, and
# DATABASE_URL is written again in the same apply.
run "restore_writes_password_and_url_together" {
  command = plan
  # an empty state (not the run above's): the database is being restored
  state_key = "restore"

  module {
    source = "./site"
  }

  variables {
    db_restore_snapshot_identifier = "townsquare-production-power-off-20261216-153000"
    server_task_definition         = "arn:aws:ecs:ca-central-1:009960124252:task-definition/townsquare-production-server:42"
  }

  assert {
    condition     = aws_db_instance.main[0].snapshot_identifier == "townsquare-production-power-off-20261216-153000" && aws_db_instance.main[0].password_wo_version == 1
    error_message = "A restore sets the password (password_wo is sent on create)."
  }

  assert {
    condition     = length(aws_secretsmanager_secret_version.database_url) == 1 && aws_secretsmanager_secret_version.database_url[0].secret_string_wo_version == aws_db_instance.main[0].password_wo_version
    error_message = "DATABASE_URL is written with the same password version as the database."
  }
}
