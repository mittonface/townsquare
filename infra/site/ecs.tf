# The game server: an ECR repository and one ARM64 Fargate task behind the ALB.
#
# Terraform owns the task definition's settings; the deploy workflow
# (.github/workflows/deploy.yml) takes the newest revision of the family,
# swaps in the image it just pushed, registers that and rolls the service.
# So a settings change applied here goes live with the next deploy (run the
# workflow by hand to apply it at once), and Terraform ignores which revision
# the service runs.

resource "aws_ecr_repository" "server" {
  name                 = "townsquare-server"
  image_tag_mutability = "IMMUTABLE"
  # images are rebuilt from git; don't block terraform destroy
  force_delete = true

  image_scanning_configuration {
    scan_on_push = true
  }

  encryption_configuration {
    encryption_type = "AES256"
  }
}

resource "aws_ecr_lifecycle_policy" "server" {
  repository = aws_ecr_repository.server.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the last 20 images"
      selection = {
        tagStatus   = "any"
        countType   = "imageCountMoreThan"
        countNumber = 20
      }
      action = { type = "expire" }
    }]
  })
}

resource "aws_ecs_cluster" "main" {
  name = local.name

  setting {
    name  = "containerInsights"
    value = "disabled" # about USD 3+/month; turn on when it's worth it
  }
}

resource "aws_cloudwatch_log_group" "server" {
  name              = "/ecs/${local.name}/server"
  retention_in_days = var.log_retention_days
}

# --- IAM ----------------------------------------------------------------------

data "aws_iam_policy_document" "ecs_tasks_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
    condition {
      test     = "ArnLike"
      variable = "aws:SourceArn"
      values   = ["arn:${data.aws_partition.current.partition}:ecs:${var.region}:${data.aws_caller_identity.current.account_id}:*"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
}

# Used by ECS to start the task: pull the image, write logs, read secrets.
resource "aws_iam_role" "execution" {
  name                 = "${local.name}-server-execution"
  assume_role_policy   = data.aws_iam_policy_document.ecs_tasks_assume.json
  permissions_boundary = var.permissions_boundary_arn
}

resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

data "aws_iam_policy_document" "execution_secrets" {
  statement {
    actions = ["secretsmanager:GetSecretValue"]
    resources = concat(
      [
        aws_secretsmanager_secret.database_url.arn,
        aws_secretsmanager_secret.metrics_token.arn,
        aws_secretsmanager_secret.sandbox_accounts.arn,
      ],
      aws_secretsmanager_secret.livekit[*].arn,
    )
  }
}

resource "aws_iam_role_policy" "execution_secrets" {
  name   = "read-server-secrets"
  role   = aws_iam_role.execution.id
  policy = data.aws_iam_policy_document.execution_secrets.json
}

# The server's own role: ECS Exec (node admin.js) and the custom avatars it
# stores (avatars.tf), nothing else.
resource "aws_iam_role" "task" {
  name                 = "${local.name}-server-task"
  assume_role_policy   = data.aws_iam_policy_document.ecs_tasks_assume.json
  permissions_boundary = var.permissions_boundary_arn
}

data "aws_iam_policy_document" "task_exec" {
  statement {
    actions = [
      "ssmmessages:CreateControlChannel",
      "ssmmessages:CreateDataChannel",
      "ssmmessages:OpenControlChannel",
      "ssmmessages:OpenDataChannel",
    ]
    resources = ["*"] # these actions have no resource types
  }
}

resource "aws_iam_role_policy" "task_exec" {
  name   = "ecs-exec"
  role   = aws_iam_role.task.id
  policy = data.aws_iam_policy_document.task_exec.json
}

# Write, read and delete avatars, under avatars/ only. No s3:ListBucket, so a
# missing key reads as 403 AccessDenied rather than 404, which the server
# treats as missing.
data "aws_iam_policy_document" "task_avatars" {
  statement {
    actions   = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.avatars.arn}/avatars/*"]
  }
}

resource "aws_iam_role_policy" "task_avatars" {
  name   = "avatars"
  role   = aws_iam_role.task.id
  policy = data.aws_iam_policy_document.task_avatars.json
}

# --- Task and service -------------------------------------------------------

locals {
  server_container = "server"
  server_service   = "server"

  # Voice (livekit.tf): all three LIVEKIT_* or none, which hides voice
  server_livekit_environment = local.livekit_enabled ? [
    { name = "LIVEKIT_URL", value = local.livekit_url },
  ] : []
  server_livekit_secrets = local.livekit_enabled ? [
    { name = "LIVEKIT_API_KEY", valueFrom = "${aws_secretsmanager_secret.livekit[0].arn}:api_key::" },
    { name = "LIVEKIT_API_SECRET", valueFrom = "${aws_secretsmanager_secret.livekit[0].arn}:api_secret::" },
  ] : []
}

resource "aws_ecs_task_definition" "server" {
  family                   = "${local.name}-server"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.server_cpu
  memory                   = var.server_memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64"
  }

  container_definitions = jsonencode([{
    name = local.server_container
    # Replaced by every deploy with the image it pushed. Until the first
    # deploy there is no image, and the task can't start: that's expected.
    image     = "${aws_ecr_repository.server.repository_url}:initial"
    essential = true

    portMappings = [{
      containerPort = local.server_port
      protocol      = "tcp"
    }]

    environment = concat([
      { name = "NODE_ENV", value = "production" },
      { name = "PORT", value = tostring(local.server_port) },
      { name = "ALLOWED_ORIGINS", value = "https://${var.domain_name}" },
      # client -> CloudFront -> ALB -> task. CloudFront sets X-Forwarded-For
      # to the viewer's address (after anything the viewer sent) and the ALB
      # appends CloudFront's, so the client is the second entry from the end.
      { name = "TRUST_PROXY", value = "2" },
      { name = "LOG_LEVEL", value = var.server_log_level },
      # custom avatars go to S3 (avatars.tf), with the task role
      { name = "AVATAR_BUCKET", value = aws_s3_bucket.avatars.bucket },
      { name = "AVATAR_BUCKET_REGION", value = var.region },
      ],
      local.server_livekit_environment,
    )

    secrets = concat([
      { name = "DATABASE_URL", valueFrom = aws_secretsmanager_secret.database_url.arn },
      { name = "METRICS_TOKEN", valueFrom = aws_secretsmanager_secret.metrics_token.arn },
      # the bot sandbox's allow-list (sandbox.tf)
      { name = "SANDBOX_ACCOUNTS", valueFrom = aws_secretsmanager_secret.sandbox_accounts.arn },
      ],
      local.server_livekit_secrets,
    )

    logConfiguration = {
      logDriver = "awslogs"
      options = {
        awslogs-group         = aws_cloudwatch_log_group.server.name
        awslogs-region        = var.region
        awslogs-stream-prefix = "server"
      }
    }

    # SIGTERM -> the server closes every socket with 1001 and exits; it takes
    # well under a second, so 30 s is plenty before SIGKILL
    stopTimeout = 30

    linuxParameters = {
      initProcessEnabled = true # recommended for ECS Exec
    }
  }])

  # the secrets must exist before a task can start
  depends_on = [
    aws_secretsmanager_secret_version.database_url,
    aws_secretsmanager_secret_version.metrics_token,
    aws_secretsmanager_secret_version.sandbox_accounts,
    aws_secretsmanager_secret_version.livekit,
  ]
}

# Power idle and off destroy the service with the ALB (an in-place removal of
# its only load balancer isn't reliable; the Power workflow scales it to 0
# first); power on creates it again, on the revision the Power workflow
# registers with the current image (server_task_definition), never on
# Terraform's own, whose image doesn't exist.
resource "aws_ecs_service" "server" {
  count = local.alb_enabled ? 1 : 0

  name    = local.server_service
  cluster = aws_ecs_cluster.main.id
  # only when created: the deploy workflow registers revisions with new
  # images afterwards (ignore_changes below)
  task_definition = var.server_task_definition != "" ? var.server_task_definition : aws_ecs_task_definition.server.arn
  # the service exists only while power is on (infra/README.md, "Power modes")
  desired_count = var.server_desired_count
  launch_type   = "FARGATE"

  enable_execute_command = true
  propagate_tags         = "SERVICE"

  # start the new task, wait until it's healthy, then drain the old one
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 200

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  # migrations run on start; give them time before health checks count
  health_check_grace_period_seconds = 60

  network_configuration {
    subnets          = aws_subnet.public[*].id
    security_groups  = [aws_security_group.server.id]
    assign_public_ip = true # no NAT gateway: see network.tf
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.server[0].arn
    container_name   = local.server_container
    container_port   = local.server_port
  }

  # the deploy workflow registers revisions with new images
  lifecycle {
    ignore_changes = [task_definition]
  }

  # power on: tasks start once the database (restored, if it was off), its
  # DATABASE_URL (a restore sets a new password: database.tf) and the
  # listener rule exist
  depends_on = [
    aws_lb_listener_rule.from_cloudfront,
    aws_db_instance.main,
    aws_secretsmanager_secret_version.database_url,
  ]
}
