# The deploy workflow reads these after every apply: `deploy` feeds the app
# and server jobs, and the DNS outputs go to its job summary (and to the plan
# comment, once known). Nothing is copied into repository variables by hand.

output "site_enabled" {
  description = "Whether the site exists (site_enabled in terraform.tfvars)."
  value       = local.site_enabled
}

output "dns_automated" {
  description = "Whether Terraform manages the DNS records in Cloudflare."
  value       = local.dns_automated
}

output "acm_validation_records" {
  description = "Certificate validation CNAMEs. Without Cloudflare automation, add them at the DNS provider, and leave them there (ACM renews through them)."
  value       = local.acm_validation_records
}

output "certificate_status" {
  description = "ACM status of each certificate (PENDING_VALIDATION until the records resolve, then ISSUED), as of the last refresh."
  value = {
    (var.domain_name)        = aws_acm_certificate.app.status
    (var.origin_domain_name) = aws_acm_certificate.origin.status
  }
}

output "dns_records" {
  description = "The site's CNAMEs, once it exists. Without Cloudflare automation, add them at the DNS provider. No play-origin while power is off (no ALB)."
  value = local.site_enabled ? merge(
    {
      (var.domain_name) = {
        type  = "CNAME"
        value = module.site[0].cloudfront_domain_name
        why   = "the site (CloudFront)"
      }
    },
    var.power == "off" ? {} : {
      (var.origin_domain_name) = {
        type  = "CNAME"
        value = module.site[0].alb_dns_name
        why   = "CloudFront's origin (the ALB, which admits only CloudFront)"
      }
    },
    var.livekit_enabled ? {
      (var.livekit_domain_name) = {
        type  = "A"
        value = module.site[0].livekit.public_ip
        why   = "LiveKit signalling (voice); DNS only, every power mode"
      }
      (var.turn_domain_name) = {
        type  = "A"
        value = module.site[0].livekit.public_ip
        why   = "LiveKit TURN/TLS (voice); DNS only, every power mode"
      }
    } : {},
  ) : null
}

output "livekit" {
  description = "Self-hosted LiveKit (livekit_enabled), for the Deploy and Power workflows: its URL, health check, address and ECS service; running is whether power has it up. null when off."
  value = local.site_enabled && var.livekit_enabled ? {
    url         = module.site[0].livekit.url
    health_url  = module.site[0].livekit.health_url
    public_ip   = module.site[0].livekit.public_ip
    running     = module.site[0].livekit.running
    ecs_cluster = module.site[0].livekit.ecs_cluster
    ecs_service = module.site[0].livekit.ecs_service
  } : null
}

output "power" {
  description = "The power mode applied (on, idle or off; the Power workflow sets it) and the database it stops, deletes or restores."
  value = {
    mode                   = var.power
    db_instance_identifier = local.site_enabled ? module.site[0].db_instance_identifier : null
  }
}

output "deploy" {
  description = "What .github/workflows/deploy.yml deploys to; null until the site exists."
  value = local.site_enabled ? {
    region                     = var.region
    app_bucket                 = module.site[0].app_bucket
    cloudfront_distribution_id = module.site[0].cloudfront_distribution_id
    ecr_repository             = module.site[0].ecr_repository
    ecs_cluster                = module.site[0].ecs_cluster
    ecs_service                = module.site[0].ecs_service
    ecs_task_family            = module.site[0].ecs_task_family
    ecs_container              = module.site[0].ecs_container
    deploy_role_arn            = module.site[0].deploy_role_arn
  } : null
}

output "ecs_exec_example" {
  description = "Run node admin.js in the running server task (ECS Exec)."
  value = local.site_enabled ? join("\n", [
    "TASK=$(aws ecs list-tasks --region ${var.region} --cluster ${module.site[0].ecs_cluster} --service-name ${module.site[0].ecs_service} --query 'taskArns[0]' --output text)",
    "aws ecs execute-command --region ${var.region} --cluster ${module.site[0].ecs_cluster} --task \"$TASK\" --container ${module.site[0].ecs_container} --interactive --command \"node admin.js reset-password someone@example.com\"",
  ]) : null
}

output "network" {
  description = "The VPC, its subnets and the ECS cluster."
  value       = local.site_enabled ? module.site[0].network : null
}
