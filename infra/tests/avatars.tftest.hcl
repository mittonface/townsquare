# `terraform test` for custom avatars (infra/README.md, "Avatars"; #150), on
# the site module itself so the assertions can see its resources. Every
# provider is mocked, so the policies' JSON is "{}": these check what exists
# and where it points, not the policy statements. Run from infra/:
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
  # The run that applies (the last) needs ARNs the provider accepts as ARNs.
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::009960124252:role/mock"
    }
  }
  mock_resource "aws_cloudfront_function" {
    defaults = {
      arn = "arn:aws:cloudfront::009960124252:function/mock"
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

run "on_has_avatars" {
  command = plan

  module {
    source = "./site"
  }

  assert {
    condition = alltrue([
      aws_s3_bucket.avatars.bucket == "townsquare-production-avatars-009960124252",
      aws_s3_bucket.avatars.force_destroy != true,
      aws_iam_role_policy.task_avatars.name == "avatars",
      length([for b in aws_cloudfront_distribution.main.ordered_cache_behavior : b if b.path_pattern == "/avatars/*"]) == 1,
    ])
    error_message = "on: the avatars bucket, served by CloudFront, and the task role's access."
  }
}

run "idle_keeps_avatars" {
  command = plan

  module {
    source = "./site"
  }

  variables {
    power = "idle"
  }

  assert {
    condition = alltrue([
      aws_s3_bucket.avatars.bucket == "townsquare-production-avatars-009960124252",
      aws_s3_bucket.avatars.force_destroy != true,
      aws_iam_role_policy.task_avatars.name == "avatars",
      length([for b in aws_cloudfront_distribution.main.ordered_cache_behavior : b if b.path_pattern == "/avatars/*"]) == 1,
    ])
    error_message = "idle keeps the avatars bucket, served by CloudFront, and the task role's access."
  }
}

# The details, in off (it keeps the avatars like every mode), and applied:
# the bucket's ARN and ID, the distribution's origins and the task
# definition's JSON are only known (mock values) after an apply. off, since
# the mocked ALB resources would need valid ARNs too.
run "off_keeps_avatars_private_behind_cloudfront" {
  command = apply

  module {
    source = "./site"
  }

  variables {
    power                        = "off"
    db_final_snapshot_identifier = "townsquare-production-power-off-20261216-153000"
  }

  assert {
    condition     = aws_s3_bucket.avatars.bucket == "townsquare-production-avatars-009960124252" && aws_s3_bucket.avatars.force_destroy != true
    error_message = "The avatars bucket exists, and terraform destroy never empties it (uploads aren't in git)."
  }

  assert {
    condition = alltrue([
      aws_s3_bucket_public_access_block.avatars.block_public_acls,
      aws_s3_bucket_public_access_block.avatars.block_public_policy,
      aws_s3_bucket_public_access_block.avatars.ignore_public_acls,
      aws_s3_bucket_public_access_block.avatars.restrict_public_buckets,
      one(aws_s3_bucket_ownership_controls.avatars.rule).object_ownership == "BucketOwnerEnforced",
    ])
    error_message = "The avatars bucket is fully private, with ACLs off."
  }

  assert {
    condition     = one(one(aws_s3_bucket_server_side_encryption_configuration.avatars.rule).apply_server_side_encryption_by_default).sse_algorithm == "AES256"
    error_message = "The avatars bucket is encrypted (SSE-S3)."
  }

  assert {
    condition     = aws_s3_bucket_policy.avatars.policy == data.aws_iam_policy_document.avatars_bucket.json
    error_message = "The avatars bucket has its policy (CloudFront reads avatars/*, TLS only)."
  }

  assert {
    condition     = one(aws_s3_bucket_lifecycle_configuration.avatars.rule).abort_incomplete_multipart_upload[0].days_after_initiation == 7
    error_message = "Incomplete uploads are cleaned up."
  }

  assert {
    condition = length([
      for o in aws_cloudfront_distribution.main.origin : o
      if o.origin_id == "avatars-bucket" && o.origin_access_control_id == aws_cloudfront_origin_access_control.app.id
    ]) == 1
    error_message = "CloudFront has the avatars bucket as an origin, through OAC."
  }

  assert {
    condition = length([
      for b in aws_cloudfront_distribution.main.ordered_cache_behavior : b
      if b.path_pattern == "/avatars/*" && b.target_origin_id == "avatars-bucket" && toset(b.allowed_methods) == toset(["GET", "HEAD"]) && b.viewer_protocol_policy == "redirect-to-https" && length(b.function_association) == 0
    ]) == 1
    error_message = "/avatars/* goes to the avatars bucket, read-only, with no SPA rewrite."
  }

  assert {
    condition = length([
      for b in aws_cloudfront_distribution.main.ordered_cache_behavior : b
      if b.path_pattern == "/avatars/*" && b.cache_policy_id == data.aws_cloudfront_cache_policy.optimized.id && b.response_headers_policy_id == aws_cloudfront_response_headers_policy.security.id
    ]) == 1
    error_message = "/avatars/* is cached, with the security headers."
  }

  assert {
    condition     = aws_iam_role_policy.task_avatars.role == aws_iam_role.task.id && aws_iam_role_policy.task_avatars.policy == data.aws_iam_policy_document.task_avatars.json
    error_message = "The server's task role may write, read and delete avatars."
  }

  assert {
    condition = toset([
      for e in jsondecode(aws_ecs_task_definition.server.container_definitions)[0].environment : "${e.name}=${e.value}"
      if startswith(e.name, "AVATAR_")
    ]) == toset(["AVATAR_BUCKET=townsquare-production-avatars-009960124252", "AVATAR_BUCKET_REGION=ca-central-1"])
    error_message = "The server gets AVATAR_BUCKET and AVATAR_BUCKET_REGION."
  }
}
