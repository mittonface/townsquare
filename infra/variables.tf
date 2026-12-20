# Instance-specific values (region, hostnames, repository, OIDC subject) have
# no defaults: production sets them in terraform.tfvars and a fork in its
# own copy (fork.tfvars.example), so a forgotten one fails the plan instead
# of silently naming another instance's site.

variable "region" {
  description = "AWS region for everything except the CloudFront certificate (us-east-1), e.g. us-west-2. The same region as the AWS_REGION repository variable and the bootstrap stack."
  type        = string
  nullable    = false
}

variable "environment" {
  description = "Name used in resource names and tags."
  type        = string
  default     = "production"
}

variable "domain_name" {
  description = "The one public hostname: the app, /api/* and /v2/* (ADR 0002), e.g. play.example.org."
  type        = string
  nullable    = false
}

variable "origin_domain_name" {
  description = <<-EOT
    Hostname CloudFront uses to reach the ALB over HTTPS. It needs its own DNS
    record (a CNAME to the ALB) and certificate, but only CloudFront can use it:
    the ALB refuses everything that doesn't come through the distribution.
    E.g. play-origin.example.org.
  EOT
  type        = string
  nullable    = false
}

variable "github_repository" {
  description = "owner/name of the repository allowed to deploy, e.g. your-org/townsquare."
  type        = string
  nullable    = false
}

variable "github_oidc_subject_prefix" {
  description = "Prefix of the OIDC subject GitHub issues for the repository (immutable form, with owner and repository ids). Find it with: gh api repos/OWNER/REPO/actions/oidc/customization/sub (sub_claim_prefix)."
  type        = string
  nullable    = false

  validation {
    condition     = can(regex("^repo:[A-Za-z0-9_.-]+@[0-9]+/[A-Za-z0-9_.-]+@[0-9]+$", var.github_oidc_subject_prefix))
    error_message = "github_oidc_subject_prefix is GitHub's immutable subject prefix, repo:OWNER@OWNER_ID/REPO@REPO_ID (the bootstrap stack's GitHubSubjectPrefix)."
  }
}

variable "github_deploy_branch" {
  description = "The only branch whose workflows may assume the app/server deploy role."
  type        = string
  default     = "main"
}

variable "site_enabled" {
  description = <<-EOT
    false: create only the two ACM certificates and output their DNS
    validation records (phase 1). true: wait for both certificates to be
    issued, then create the site (phase 2). Set in terraform.tfvars, through a
    pull request (infra/README.md). With Cloudflare DNS automation the records
    are created in the same apply, so it can be true from the first apply.
    Setting it back to false destroys the site.
  EOT
  type        = bool
  default     = false
}

variable "power" {
  description = <<-EOT
    on: everything runs. idle: the ECS service, the ALB and its DNS record
    are destroyed, and the database is stopped (by the Power workflow;
    Terraform can't stop RDS). off: idle, and the database is destroyed,
    after a final snapshot (db_final_snapshot_identifier).
    CloudFront, S3, ECR, secrets, certificates, the VPC and logs stay in every
    mode. With livekit_enabled, LiveKit's instance and ECS service exist only
    while on; its Elastic IP, certificate volume, secret and DNS records stay. Never set here: the Power workflow stores it, and every workflow
    passes it as TF_VAR_power (infra/README.md, "Power modes").
  EOT
  type        = string
  default     = "on"
  nullable    = false

  validation {
    condition     = contains(["on", "idle", "off"], var.power)
    error_message = "power is on, idle or off."
  }
}

variable "db_final_snapshot_identifier" {
  description = <<-EOT
    Set by the Power workflow to switch off: the name of the database's final
    snapshot (townsquare-production-power-off-<UTC time>). While set, the
    database loses its deletion protection, so power = "off" can delete it.
    Required with power = "off".
  EOT
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition     = var.power != "off" || var.db_final_snapshot_identifier != ""
    error_message = "power = \"off\" deletes the database: set db_final_snapshot_identifier so it is snapshotted first (the Power workflow does)."
  }

  validation {
    condition     = var.db_final_snapshot_identifier == "" || (can(regex("^[A-Za-z][A-Za-z0-9-]{0,254}$", var.db_final_snapshot_identifier)) && !strcontains(var.db_final_snapshot_identifier, "--") && !endswith(var.db_final_snapshot_identifier, "-"))
    error_message = "A snapshot identifier starts with a letter and has only letters, digits and single hyphens, not at the end."
  }
}

variable "db_restore_snapshot_identifier" {
  description = <<-EOT
    The snapshot a newly created database is restored from: the latest
    power-off snapshot, when power comes back on (the workflows look it up).
    Ignored while the database exists, so it never replaces it.
  EOT
  type        = string
  default     = ""
  nullable    = false
}

variable "server_task_definition" {
  description = "Task definition ARN the ECS service is created on, when power comes back on (the Power workflow registers it with the current image). Ignored while the service exists; empty: Terraform's own revision."
  type        = string
  default     = ""
  nullable    = false
}

variable "livekit_enabled" {
  description = <<-EOT
    Self-hosted LiveKit for voice chat (infra/README.md, "Voice (LiveKit)"):
    one ARM64 EC2 instance in the ECS cluster with an Elastic IP, Caddy for
    TLS, the livekit_domain_name and turn_domain_name records, and the
    LIVEKIT_* settings for the game server. false: none of it, and the game
    server has no LIVEKIT_* variables, so the app hides voice. Set in
    terraform.tfvars, through a pull request.
  EOT
  type        = bool
  default     = false
  nullable    = false
}

variable "livekit_domain_name" {
  description = "LiveKit's signalling hostname (WSS on 443), e.g. livekit.example.org: browsers and the game server connect to it. An A record to LiveKit's Elastic IP. Required with livekit_enabled."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition     = !var.livekit_enabled || var.livekit_domain_name != ""
    error_message = "livekit_enabled needs livekit_domain_name (e.g. livekit.example.org)."
  }
}

variable "turn_domain_name" {
  description = "LiveKit's TURN/TLS hostname (443), e.g. turn.example.org, for networks that allow nothing but HTTPS. An A record to the same Elastic IP. Required with livekit_enabled."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition     = !var.livekit_enabled || var.turn_domain_name != ""
    error_message = "livekit_enabled needs turn_domain_name (e.g. turn.example.org)."
  }
}

variable "livekit_instance_type" {
  description = "EC2 instance type for LiveKit (ARM64: the AMI and images are arm64). c7g.large for cameras (#129): the video load check (spikes/livekit/RESULTS.md) puts 15 cameras beyond a t4g.small's sustained CPU."
  type        = string
  default     = "c7g.large"
}

variable "cloudflare_zone_id" {
  description = "Cloudflare zone ID of the domain. Set (from the CLOUDFLARE_ZONE_ID repository variable) to create every DNS record with Terraform; empty: add them by hand."
  type        = string
  default     = ""
}

variable "cloudflare_api_token" {
  description = "Cloudflare API token (Zone > DNS > Edit on that zone only; read-only for plans). From the workflows' secrets, never committed."
  type        = string
  default     = ""
  sensitive   = true
}

variable "sandbox_accounts" {
  description = "Account ids (comma- or space-separated) that may host sandbox games with bots (#248): the game server's SANDBOX_ACCOUNTS. From the SANDBOX_ACCOUNTS GitHub secret, never committed; empty: nobody."
  type        = string
  default     = ""
  sensitive   = true
  nullable    = false
}

variable "permissions_boundary_name" {
  description = "Managed policy the bootstrap stack makes; every IAM role this stack creates must carry it."
  type        = string
  default     = "townsquare-workload-boundary"
}

variable "vpc_cidr" {
  description = "VPC address range; /20 subnets are carved out of it."
  type        = string
  default     = "10.40.0.0/16"
}

variable "server_cpu" {
  description = "Fargate CPU units for the game server task (256 = 0.25 vCPU)."
  type        = number
  default     = 256
}

variable "server_memory" {
  description = "Fargate memory (MiB) for the game server. argon2 needs 64 MiB per hash, up to 4 at once."
  type        = number
  default     = 1024
}

variable "server_desired_count" {
  description = "Game server tasks. Keep it at 1: sessions live in one process's memory (ADR 0001)."
  type        = number
  default     = 1
}

variable "server_log_level" {
  description = "LOG_LEVEL for the server."
  type        = string
  default     = "info"
}

variable "db_instance_class" {
  description = "RDS instance class (Graviton burstable)."
  type        = string
  default     = "db.t4g.micro"
}

variable "db_allocated_storage" {
  description = "RDS storage in GiB (gp3; it grows on its own up to db_max_allocated_storage)."
  type        = number
  default     = 20
}

variable "db_max_allocated_storage" {
  description = "Upper limit for RDS storage autoscaling, in GiB."
  type        = number
  default     = 50
}

variable "db_backup_retention_days" {
  description = "Days of automated RDS backups (point-in-time restore)."
  type        = number
  default     = 7
}

variable "log_retention_days" {
  description = "CloudWatch retention for the server's logs."
  type        = number
  default     = 30
}

variable "deletion_protection" {
  description = "Protect the database from deletion. Set false (and apply) before terraform destroy. (The load balancer has none: every power switch to idle or off deletes it.)"
  type        = bool
  default     = true
}

variable "cloudfront_price_class" {
  description = "PriceClass_100 serves from North America and Europe, the cheapest."
  type        = string
  default     = "PriceClass_100"
}
