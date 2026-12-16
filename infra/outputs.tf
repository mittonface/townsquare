# Run `terraform output <name>` after each step of infra/README.md.

# Step 3: available after the targeted apply of the two certificates.
output "acm_validation_records" {
  description = "Add these CNAMEs at the DNS provider, and leave them there (ACM renews through them)."
  value = {
    for o in concat(
      tolist(aws_acm_certificate.app.domain_validation_options),
      tolist(aws_acm_certificate.origin.domain_validation_options),
    ) :
    o.domain_name => {
      type  = o.resource_record_type
      name  = o.resource_record_name
      value = o.resource_record_value
    }
  }
}

# Step 5: after the full apply.
output "dns_records" {
  description = "Add these CNAMEs at the DNS provider once the full apply has finished."
  value = {
    app = {
      type  = "CNAME"
      name  = var.domain_name
      value = aws_cloudfront_distribution.main.domain_name
    }
    origin = {
      type  = "CNAME"
      name  = var.origin_domain_name
      value = aws_lb.main.dns_name
    }
  }
}

output "cloudfront_domain_name" {
  description = "The distribution's own hostname (the target of the app CNAME)."
  value       = aws_cloudfront_distribution.main.domain_name
}

output "ecr_repository_url" {
  description = "Where the deploy workflow pushes the server image."
  value       = aws_ecr_repository.server.repository_url
}

output "deploy_role_arn" {
  description = "The role GitHub Actions assumes (AWS_DEPLOY_ROLE_ARN)."
  value       = aws_iam_role.deploy.arn
}

output "github_variables" {
  description = "Repository variables for .github/workflows/deploy.yml. Paste the commands, or set them under Settings > Secrets and variables > Actions > Variables."
  value       = <<-EOT
    gh variable set AWS_REGION --body '${var.region}'
    gh variable set AWS_DEPLOY_ROLE_ARN --body '${aws_iam_role.deploy.arn}'
    gh variable set APP_BUCKET --body '${aws_s3_bucket.app.id}'
    gh variable set CLOUDFRONT_DISTRIBUTION_ID --body '${aws_cloudfront_distribution.main.id}'
    gh variable set ECR_REPOSITORY --body '${aws_ecr_repository.server.name}'
    gh variable set ECS_CLUSTER --body '${aws_ecs_cluster.main.name}'
    gh variable set ECS_SERVICE --body '${aws_ecs_service.server.name}'
    gh variable set ECS_TASK_FAMILY --body '${aws_ecs_task_definition.server.family}'
    gh variable set ECS_CONTAINER --body '${local.server_container}'
  EOT
}

output "ecs_exec_example" {
  description = "Open a shell-less admin command in the running server task (ECS Exec)."
  value       = <<-EOT
    TASK=$(aws ecs list-tasks --region ${var.region} --cluster ${aws_ecs_cluster.main.name} --service-name ${aws_ecs_service.server.name} --query 'taskArns[0]' --output text)
    aws ecs execute-command --region ${var.region} --cluster ${aws_ecs_cluster.main.name} --task "$TASK" --container ${local.server_container} --interactive --command "node admin.js reset-password someone@example.com"
  EOT
}

# For the voice service later (ADR 0001): it joins this VPC and cluster.
output "network" {
  description = "IDs a future service (e.g. LiveKit) would reuse."
  value = {
    vpc_id             = aws_vpc.main.id
    public_subnet_ids  = aws_subnet.public[*].id
    private_subnet_ids = aws_subnet.private[*].id
    cluster_name       = aws_ecs_cluster.main.name
  }
}
