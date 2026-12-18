# The production stack. Applied only by GitHub Actions
# (.github/workflows/deploy.yml, on merges to main); pull requests into main
# get a plan comment (.github/workflows/infra-plan.yml). infra/README.md.
#
# The site (network, ALB, CloudFront, ECS, RDS) is a module that exists only
# once the certificates can be validated: see certificates.tf.
#
# Only the committed site_enabled switches it, never Cloudflare automation on
# its own: otherwise removing the CLOUDFLARE_ZONE_ID variable would make the
# next deploy destroy the whole site, with no pull request to show it.

locals {
  site_enabled = var.site_enabled

  # Made by the bootstrap stack (infra/bootstrap/bootstrap.cfn.yml), not here
  account_id               = data.aws_caller_identity.current.account_id
  github_oidc_provider_arn = "arn:${data.aws_partition.current.partition}:iam::${local.account_id}:oidc-provider/token.actions.githubusercontent.com"
  permissions_boundary_arn = "arn:${data.aws_partition.current.partition}:iam::${local.account_id}:policy/${var.permissions_boundary_name}"
}

module "site" {
  source = "./site"
  count  = local.site_enabled ? 1 : 0

  region                     = var.region
  environment                = var.environment
  domain_name                = var.domain_name
  origin_domain_name         = var.origin_domain_name
  github_repository          = var.github_repository
  github_oidc_subject_prefix = var.github_oidc_subject_prefix
  github_deploy_branch       = var.github_deploy_branch
  vpc_cidr                   = var.vpc_cidr
  server_cpu                 = var.server_cpu
  server_memory              = var.server_memory
  server_desired_count       = var.server_desired_count
  server_log_level           = var.server_log_level
  db_instance_class          = var.db_instance_class
  db_allocated_storage       = var.db_allocated_storage
  db_max_allocated_storage   = var.db_max_allocated_storage
  db_backup_retention_days   = var.db_backup_retention_days
  log_retention_days         = var.log_retention_days
  deletion_protection        = var.deletion_protection
  cloudfront_price_class     = var.cloudfront_price_class

  power                          = var.power
  db_final_snapshot_identifier   = var.db_final_snapshot_identifier
  db_restore_snapshot_identifier = var.db_restore_snapshot_identifier
  server_task_definition         = var.server_task_definition

  livekit_enabled       = var.livekit_enabled
  livekit_domain_name   = var.livekit_domain_name
  turn_domain_name      = var.turn_domain_name
  livekit_instance_type = var.livekit_instance_type

  sandbox_accounts = var.sandbox_accounts

  app_certificate_arn      = aws_acm_certificate_validation.app[0].certificate_arn
  origin_certificate_arn   = aws_acm_certificate_validation.origin[0].certificate_arn
  github_oidc_provider_arn = local.github_oidc_provider_arn
  permissions_boundary_arn = local.permissions_boundary_arn
}
