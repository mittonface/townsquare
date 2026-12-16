variable "region" {
  description = "Region for everything except the CloudFront certificate."
  type        = string
  default     = "ca-central-1"
}

variable "environment" {
  description = "Name used in resource names and tags."
  type        = string
  default     = "production"
}

variable "domain_name" {
  description = "The one public hostname: the app, /api/* and /v2/* (ADR 0002)."
  type        = string
  default     = "play.ottawaplaysbotc.com"
}

variable "origin_domain_name" {
  description = <<-EOT
    Hostname CloudFront uses to reach the ALB over HTTPS. It needs its own DNS
    record (a CNAME to the ALB) and certificate, but only CloudFront can use it:
    the ALB refuses everything that doesn't come through the distribution.
  EOT
  type        = string
  default     = "play-origin.ottawaplaysbotc.com"
}

variable "github_repository" {
  description = "owner/name of the repository allowed to deploy."
  type        = string
  default     = "mittonface/townsquare"
}

variable "github_deploy_branch" {
  description = "The only branch whose workflows may assume the deploy role."
  type        = string
  default     = "main"
}

variable "create_github_oidc_provider" {
  description = "false if the account already has the token.actions.githubusercontent.com OIDC provider (there can be only one)."
  type        = bool
  default     = true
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
  description = "Protect the database and load balancer from deletion. Set false (and apply) before terraform destroy."
  type        = bool
  default     = true
}

variable "cloudfront_price_class" {
  description = "PriceClass_100 serves from North America and Europe, the cheapest."
  type        = string
  default     = "PriceClass_100"
}
