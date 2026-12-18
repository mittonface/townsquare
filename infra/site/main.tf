# Everything that serves the site: network, ALB, CloudFront and the app
# bucket, the avatars bucket, ECS, RDS and the deploy role.
#
# The root stack (infra/main.tf) instantiates this module only once both
# certificates can be issued (site_enabled = true): an
# ALB listener and a CloudFront distribution can't use a certificate that
# isn't. The variables mirror the root's; infra/variables.tf describes them.

# The constraints repeat the root's (infra/versions.tf) for tflint; the root's
# lock file decides what is installed.
terraform {
  required_version = ">= 1.11"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.7"
    }
  }
}

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

variable "region" { type = string }
variable "environment" { type = string }
variable "domain_name" { type = string }
variable "origin_domain_name" { type = string }
variable "github_repository" { type = string }
variable "github_oidc_subject_prefix" { type = string }
variable "github_deploy_branch" { type = string }
variable "vpc_cidr" { type = string }
variable "server_cpu" { type = number }
variable "server_memory" { type = number }
variable "server_desired_count" { type = number }
variable "server_log_level" { type = string }
variable "db_instance_class" { type = string }
variable "db_allocated_storage" { type = number }
variable "db_max_allocated_storage" { type = number }
variable "db_backup_retention_days" { type = number }
variable "log_retention_days" { type = number }
variable "deletion_protection" { type = bool }
variable "cloudfront_price_class" { type = string }
variable "power" { type = string }
variable "db_final_snapshot_identifier" { type = string }
variable "db_restore_snapshot_identifier" { type = string }
variable "server_task_definition" { type = string }
variable "livekit_enabled" { type = bool }
variable "livekit_domain_name" { type = string }
variable "turn_domain_name" { type = string }
variable "livekit_instance_type" { type = string }

# Power modes (infra/README.md): what runs in each.
locals {
  # The ALB, its listener, rule and target group, the ECS service (and the
  # play-origin record): only while the server runs. Idle and off have no
  # origin, so CloudFront shows closed.html (#172: the ALB and its two public
  # addresses cost about USD 27/month just to answer 503 while idle).
  alb_enabled = var.power == "on"
  # the database exists (stopped while idle, by the Power workflow)
  db_enabled = var.power != "off"
  # Switching off is under way: the database's final snapshot is named, and
  # it loses its deletion protection so it can go.
  releasing = var.db_final_snapshot_identifier != ""
  # LiveKit (livekit.tf): what persists while it's enabled (the Elastic IP,
  # the certificate volume, the secret), and the compute, only while power
  # is on (the instance and the ECS service)
  livekit_enabled = var.livekit_enabled
  livekit_running = var.livekit_enabled && var.power == "on"
}

variable "app_certificate_arn" {
  description = "The issued us-east-1 certificate for domain_name (CloudFront)."
  type        = string
}

variable "origin_certificate_arn" {
  description = "The issued certificate for origin_domain_name (the ALB)."
  type        = string
}

variable "github_oidc_provider_arn" {
  description = "The token.actions.githubusercontent.com provider (made by the bootstrap stack)."
  type        = string
}

variable "permissions_boundary_arn" {
  description = "Boundary every IAM role here carries: the apply role may only create roles with it."
  type        = string
}

output "app_bucket" {
  value = aws_s3_bucket.app.id
}

output "avatars_bucket" {
  value = aws_s3_bucket.avatars.id
}

output "cloudfront_distribution_id" {
  value = aws_cloudfront_distribution.main.id
}

output "cloudfront_domain_name" {
  value = aws_cloudfront_distribution.main.domain_name
}

# null unless power is on (no ALB)
output "alb_dns_name" {
  value = one(aws_lb.main[*].dns_name)
}

output "db_instance_identifier" {
  value = local.name
}

output "ecr_repository" {
  value = aws_ecr_repository.server.name
}

output "ecr_repository_url" {
  value = aws_ecr_repository.server.repository_url
}

output "ecs_cluster" {
  value = aws_ecs_cluster.main.name
}

output "ecs_service" {
  # a fixed name: the service exists only while power is on
  value = local.server_service
}

output "ecs_task_family" {
  value = aws_ecs_task_definition.server.family
}

output "ecs_container" {
  value = local.server_container
}

output "deploy_role_arn" {
  value = aws_iam_role.deploy.arn
}

# The LIVEKIT_* the game server gets (names, and LIVEKIT_URL's value): none
# without voice
output "server_livekit_variables" {
  value = merge(
    { for e in local.server_livekit_environment : e.name => e.value },
    { for e in local.server_livekit_secrets : e.name => "(secret)" },
  )
}

# null unless livekit_enabled
output "livekit" {
  value = local.livekit_enabled ? {
    url         = local.livekit_url
    health_url  = "https://${var.livekit_domain_name}/"
    public_ip   = aws_eip.livekit[0].public_ip
    running     = local.livekit_running
    ecs_cluster = aws_ecs_cluster.main.name
    ecs_service = local.livekit_service
    secret_arn  = aws_secretsmanager_secret.livekit[0].arn
    volume_id   = aws_ebs_volume.livekit_data[0].id
    images      = [local.livekit_image, local.caddy_image]
  } : null
}

output "network" {
  value = {
    vpc_id             = aws_vpc.main.id
    public_subnet_ids  = aws_subnet.public[*].id
    private_subnet_ids = aws_subnet.private[*].id
    cluster_name       = aws_ecs_cluster.main.name
  }
}
