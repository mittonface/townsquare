# `terraform test` for power modes (infra/README.md, "Power modes"), on the
# site module itself so the assertions can see its resources. Every provider
# is mocked. Run from infra/:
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
}

mock_provider "random" {}

# The module's inputs, as infra/main.tf passes them (defaults of
# infra/variables.tf). Runs override power and the snapshot names.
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
  livekit_enabled                = false
  livekit_domain_name            = "livekit.ottawaplaysbotc.com"
  turn_domain_name               = "turn.ottawaplaysbotc.com"
  livekit_instance_type          = "t4g.small"
}

run "on_runs_everything" {
  command = plan

  module {
    source = "./site"
  }

  assert {
    condition     = length(aws_lb.main) == 1 && length(aws_lb_listener.https) == 1 && length(aws_lb_listener_rule.from_cloudfront) == 1 && length(aws_lb_target_group.server) == 1
    error_message = "on: the ALB, listener, rule and target group exist."
  }

  assert {
    condition     = aws_lb_listener_rule.from_cloudfront[0].action[0].type == "forward"
    error_message = "on: the ALB forwards to the game server."
  }

  assert {
    condition     = length(aws_ecs_service.server) == 1 && aws_ecs_service.server[0].desired_count == 1 && length(aws_ecs_service.server[0].load_balancer) == 1
    error_message = "on: one task, behind the target group."
  }

  assert {
    condition     = length(aws_db_instance.main) == 1 && aws_db_instance.main[0].engine_version == "17"
    error_message = "on: a database on Postgres 17."
  }

  assert {
    condition     = aws_db_instance.main[0].deletion_protection && !aws_lb.main[0].enable_deletion_protection
    error_message = "The database is protected from deletion; the ALB isn't (every switch to idle or off deletes it)."
  }

  assert {
    condition     = aws_db_instance.main[0].skip_final_snapshot == false && aws_db_instance.main[0].final_snapshot_identifier == "townsquare-production-final"
    error_message = "The database is never deleted without a final snapshot."
  }

  assert {
    condition     = length(aws_secretsmanager_secret_version.database_url) == 1
    error_message = "on: DATABASE_URL has a value."
  }

  # #171: as AWS reports it (a static parameter), or every plan shows a change
  assert {
    condition = length([
      for p in aws_db_parameter_group.main.parameter : p
      if p.name == "rds.force_ssl" && p.value == "1" && p.apply_method == "pending-reboot"
    ]) == 1
    error_message = "rds.force_ssl is 1, with apply_method pending-reboot."
  }

  assert {
    condition = toset([for r in aws_cloudfront_distribution.main.custom_error_response : r.error_code]) == toset([502, 504]) && alltrue([
      for r in aws_cloudfront_distribution.main.custom_error_response :
      r.response_page_path == "/closed.html" && r.response_code == r.error_code && r.error_caching_min_ttl <= 10
    ])
    error_message = "CloudFront shows /closed.html for 502 and 504 only (never 503: the server's own JSON errors), keeping the status, briefly cached."
  }
}

# #172: idle has no ALB (about USD 27/month with its two public addresses),
# like off; CloudFront shows closed.html. Only the database stays, stopped.
run "idle_stops_the_server_and_the_alb" {
  command = plan

  module {
    source = "./site"
  }

  variables {
    power = "idle"
  }

  assert {
    condition     = length(aws_ecs_service.server) == 0
    error_message = "idle: no ECS service (it goes with the ALB, as in off)."
  }

  assert {
    condition     = length(aws_lb.main) == 0 && length(aws_lb_listener.https) == 0 && length(aws_lb_listener_rule.from_cloudfront) == 0 && length(aws_lb_target_group.server) == 0
    error_message = "idle: no ALB, listener, rule or target group."
  }

  assert {
    condition     = output.alb_dns_name == null
    error_message = "idle: no ALB address (and so no play-origin record)."
  }

  assert {
    condition     = toset([for r in aws_cloudfront_distribution.main.custom_error_response : r.error_code]) == toset([502, 504]) && alltrue([for r in aws_cloudfront_distribution.main.custom_error_response : r.response_page_path == "/closed.html"])
    error_message = "idle: CloudFront can't reach the origin and shows /closed.html, as in off."
  }

  assert {
    condition     = length(aws_db_instance.main) == 1 && aws_db_instance.main[0].deletion_protection
    error_message = "idle keeps the database (the workflow stops it), still protected."
  }

  assert {
    condition     = length(aws_secretsmanager_secret_version.database_url) == 1
    error_message = "idle: DATABASE_URL keeps its value."
  }

  assert {
    condition     = aws_cloudfront_distribution.main.enabled && aws_s3_bucket.app.force_destroy
    error_message = "The app is served in every mode."
  }

  assert {
    condition     = aws_ecs_task_definition.server.family == "townsquare-production-server" && aws_ecr_repository.server.name == "townsquare-server"
    error_message = "idle keeps the task definition and the image repository (power on registers a revision and creates the service)."
  }
}

# The Power workflow's first apply when switching off: the idle
# configuration, targeted at the database, plus the snapshot name, so the
# deletion has what it needs in the state.
run "releasing_lifts_deletion_protection" {
  command = plan

  module {
    source = "./site"
  }

  variables {
    power                        = "idle"
    db_final_snapshot_identifier = "townsquare-production-power-off-20261216-153000"
  }

  assert {
    condition     = aws_db_instance.main[0].final_snapshot_identifier == "townsquare-production-power-off-20261216-153000" && aws_db_instance.main[0].skip_final_snapshot == false
    error_message = "The final snapshot gets the workflow's name."
  }

  assert {
    condition     = !aws_db_instance.main[0].deletion_protection
    error_message = "Deletion protection is lifted so power off can delete it."
  }

  assert {
    condition     = length(aws_db_instance.main) == 1
    error_message = "Releasing alone deletes nothing."
  }
}

run "off_keeps_only_the_cheap_parts" {
  command = plan

  module {
    source = "./site"
  }

  variables {
    power                        = "off"
    db_final_snapshot_identifier = "townsquare-production-power-off-20261216-153000"
  }

  assert {
    condition     = length(aws_lb.main) == 0 && length(aws_lb_listener.https) == 0 && length(aws_lb_listener_rule.from_cloudfront) == 0 && length(aws_lb_target_group.server) == 0
    error_message = "off: no ALB, listener, rule or target group."
  }

  assert {
    condition     = length(aws_db_instance.main) == 0 && length(aws_secretsmanager_secret_version.database_url) == 0
    error_message = "off: no database (its final snapshot is taken on deletion)."
  }

  assert {
    condition     = length(aws_ecs_service.server) == 0 && output.ecs_service == "server"
    error_message = "off: no ECS service (it goes with the target group); its name stays known."
  }

  assert {
    condition     = output.alb_dns_name == null
    error_message = "off: no ALB to point play-origin at."
  }

  assert {
    condition = alltrue([
      aws_cloudfront_distribution.main.enabled,
      aws_s3_bucket.app.force_destroy,
      aws_ecr_repository.server.name == "townsquare-server",
      aws_secretsmanager_secret.database_url.name == "townsquare-production/database-url",
      aws_vpc.main.cidr_block == "10.40.0.0/16",
      aws_cloudwatch_log_group.server.retention_in_days == 30,
      aws_db_subnet_group.main.name == "townsquare-production",
      aws_db_parameter_group.main.family == "postgres17",
    ])
    error_message = "off keeps CloudFront, S3, ECR, the secrets, the VPC, the logs and the database's groups."
  }
}

run "on_restores_from_the_snapshot" {
  command = plan

  module {
    source = "./site"
  }

  variables {
    power                          = "on"
    db_restore_snapshot_identifier = "townsquare-production-power-off-20261216-153000"
  }

  assert {
    condition     = aws_db_instance.main[0].snapshot_identifier == "townsquare-production-power-off-20261216-153000"
    error_message = "Power on creates the database from the power-off snapshot."
  }

  assert {
    condition     = aws_db_instance.main[0].identifier == "townsquare-production" && aws_db_instance.main[0].username == "townsquare"
    error_message = "Restored under the same identifier and user, so DATABASE_URL and the password keep working."
  }

  assert {
    condition     = aws_db_instance.main[0].deletion_protection && aws_db_instance.main[0].final_snapshot_identifier == "townsquare-production-final"
    error_message = "The restored database is protected again."
  }

  assert {
    condition     = length(aws_lb.main) == 1 && length(aws_ecs_service.server) == 1 && aws_ecs_service.server[0].desired_count == 1 && length(aws_ecs_service.server[0].load_balancer) == 1
    error_message = "Power on brings back the ALB and the task."
  }
}

run "on_creates_the_service_on_the_workflows_revision" {
  command = plan

  module {
    source = "./site"
  }

  variables {
    server_task_definition = "arn:aws:ecs:ca-central-1:009960124252:task-definition/townsquare-production-server:42"
  }

  assert {
    condition     = aws_ecs_service.server[0].task_definition == "arn:aws:ecs:ca-central-1:009960124252:task-definition/townsquare-production-server:42"
    error_message = "A recreated service starts on the revision with the current image, not Terraform's :initial one."
  }
}
