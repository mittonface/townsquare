# `terraform test` for self-hosted LiveKit (site/livekit.tf; infra/README.md,
# "Voice (LiveKit)"), on the site module so the assertions can see its
# resources: the livekit_enabled switch, what each power mode keeps, and the
# app's headers. Every provider is mocked. Run from infra/:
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

run "disabled_creates_nothing" {
  command = plan

  module {
    source = "./site"
  }

  variables {
    livekit_enabled = false
  }

  assert {
    condition = alltrue([
      length(aws_eip.livekit) == 0,
      length(aws_ebs_volume.livekit_data) == 0,
      length(aws_secretsmanager_secret.livekit) == 0,
      length(aws_secretsmanager_secret_version.livekit) == 0,
      length(random_password.livekit_api_key) == 0,
      length(aws_security_group.livekit) == 0,
      length(aws_vpc_security_group_ingress_rule.livekit) == 0,
      length(aws_vpc_security_group_ingress_rule.livekit_relay) == 0,
      length(aws_vpc_security_group_ingress_rule.livekit_relay_self) == 0,
      length(aws_iam_role_policy.livekit_instance) == 0,
      length(aws_iam_role.livekit_instance) == 0,
      length(aws_iam_role.livekit_execution) == 0,
      length(aws_iam_instance_profile.livekit) == 0,
      length(aws_ecs_task_definition.livekit) == 0,
      length(aws_cloudwatch_log_group.livekit) == 0,
      length(aws_instance.livekit) == 0,
      length(aws_eip_association.livekit) == 0,
      length(aws_volume_attachment.livekit_data) == 0,
      length(aws_ecs_service.livekit) == 0,
      length(data.aws_ssm_parameter.ecs_ami) == 0,
    ])
    error_message = "livekit_enabled = false creates nothing for LiveKit."
  }

  assert {
    condition     = output.livekit == null
    error_message = "No livekit output while it's off."
  }

  assert {
    condition     = output.server_livekit_variables == {}
    error_message = "Without LiveKit the game server gets no LIVEKIT_* variables (voice stays hidden)."
  }

  # exactly what production has today, so the merge changes nothing
  assert {
    condition     = strcontains(aws_cloudfront_response_headers_policy.security.security_headers_config[0].content_security_policy[0].content_security_policy, "; connect-src 'self' wss://play.ottawaplaysbotc.com https:; ")
    error_message = "Without LiveKit, connect-src is unchanged."
  }

  assert {
    condition     = one([for i in aws_cloudfront_response_headers_policy.security.custom_headers_config[0].items : i.value if i.header == "Permissions-Policy"]) == "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
    error_message = "Without LiveKit, the microphone stays blocked."
  }

  assert {
    condition     = length([for b in aws_cloudfront_distribution.main.ordered_cache_behavior : b if b.path_pattern == "/livekit/*"]) == 0
    error_message = "Without LiveKit, CloudFront has no /livekit/* behaviour."
  }

  assert {
    condition     = toset(flatten([for c in aws_lb_listener_rule.from_cloudfront[0].condition : [for p in c.path_pattern : p.values]])) == toset(["/api/*", "/v2/*"])
    error_message = "Without LiveKit, the ALB rule's paths are unchanged."
  }
}

run "on_runs_livekit" {
  command = plan

  module {
    source = "./site"
  }

  assert {
    condition     = length(aws_instance.livekit) == 1 && length(aws_ecs_service.livekit) == 1 && length(aws_eip_association.livekit) == 1 && length(aws_volume_attachment.livekit_data) == 1
    error_message = "on: the instance (with the Elastic IP and the certificate volume) and the ECS service."
  }

  assert {
    condition     = aws_instance.livekit[0].instance_type == "c7g.large" && aws_instance.livekit[0].ami == "ami-0123456789abcdef0" && aws_instance.livekit[0].metadata_options[0].http_tokens == "required"
    error_message = "One instance of livekit_instance_type (c7g.large) from the ECS-optimised AMI (SSM parameter), IMDSv2 only, no SSH key."
  }

  assert {
    condition     = aws_ecs_service.livekit[0].launch_type == "EC2" && aws_ecs_service.livekit[0].desired_count == 1 && aws_ecs_service.livekit[0].deployment_minimum_healthy_percent == 0
    error_message = "One LiveKit task on the EC2 instance; a roll stops the old task first (they share the host's ports)."
  }

  assert {
    condition     = aws_ecs_task_definition.livekit[0].network_mode == "host" && aws_ecs_task_definition.livekit[0].runtime_platform[0].cpu_architecture == "ARM64"
    error_message = "Host networking on ARM64."
  }

  assert {
    condition = alltrue([
      for image in output.livekit.images :
      can(regex("^[a-z0-9/-]+:v[0-9.]+@sha256:[0-9a-f]{64}$", image))
    ])
    error_message = "Every LiveKit image is pinned by digest."
  }

  assert {
    condition     = aws_ebs_volume.livekit_data[0].availability_zone == "ca-central-1a" && aws_ebs_volume.livekit_data[0].encrypted
    error_message = "The certificate volume is encrypted, in the instance's availability zone."
  }

  assert {
    condition = toset([for r in aws_vpc_security_group_ingress_rule.livekit : "${r.from_port}/${r.ip_protocol}"]) == toset(["443/tcp", "80/tcp", "7881/tcp", "7882/udp"]) && alltrue([
      for r in aws_vpc_security_group_ingress_rule.livekit : r.from_port == r.to_port
    ])
    error_message = "LiveKit admits 443/tcp, 80/tcp (ACME), 7881/tcp and 7882/udp from anywhere, nothing else."
  }

  assert {
    condition     = aws_vpc_security_group_ingress_rule.livekit_relay[0].ip_protocol == "udp" && aws_vpc_security_group_ingress_rule.livekit_relay[0].from_port == 30000 && aws_vpc_security_group_ingress_rule.livekit_relay[0].to_port == 30255
    error_message = "The TURN relay range, 30000-30255/udp, is open (to the Elastic IP only: LiveKit's media hairpins through it)."
  }

  assert {
    condition = alltrue([
      for st in data.aws_iam_policy_document.livekit_instance[0].statement : alltrue([
        for a in st.actions : startswith(a, "ecs:")
      ])
    ])
    error_message = "The instance role (reachable from the host-network containers) has only ECS agent actions: no logs, ECR or SSM."
  }

  assert {
    condition = alltrue([
      for st in data.aws_iam_policy_document.livekit_instance[0].statement :
      st.sid == "EcsAgentDiscover" ? st.actions == toset(["ecs:DiscoverPollEndpoint"]) : !contains(st.actions, "ecs:DiscoverPollEndpoint")
    ])
    error_message = "Only ecs:DiscoverPollEndpoint (which has no resource type) is in the unscoped statement."
  }

  assert {
    condition = one([for st in data.aws_iam_policy_document.livekit_instance[0].statement : st.resources if st.sid == "EcsAgent"]) == toset([
      "arn:aws:ecs:ca-central-1:009960124252:cluster/townsquare-production",
      "arn:aws:ecs:ca-central-1:009960124252:container-instance/townsquare-production/*",
    ])
    error_message = "The ECS agent's actions are scoped to this cluster and its container instances."
  }

  assert {
    condition = one([
      for st in data.aws_iam_policy_document.livekit_execution_secrets[0].statement : st if st.sid == "Logs"
      ]).actions == toset(["logs:CreateLogStream", "logs:PutLogEvents"]) && one([
      for st in data.aws_iam_policy_document.livekit_execution_secrets[0].statement : st if st.sid == "Logs"
    ]).resources == toset(["arn:aws:logs:ca-central-1:009960124252:log-group:/ecs/townsquare-production/livekit:*"])
    error_message = "The execution role writes the containers' logs (the ECS AMI's awslogs override), on LiveKit's log group only."
  }

  assert {
    condition     = alltrue([for st in data.aws_iam_policy_document.livekit_execution_secrets[0].statement : alltrue([for a in st.actions : contains(["secretsmanager:GetSecretValue", "logs:CreateLogStream", "logs:PutLogEvents"], a)])])
    error_message = "The execution role reads the LiveKit secret and writes its logs, nothing else (no ECR)."
  }

  assert {
    condition     = aws_vpc_security_group_ingress_rule.livekit_relay_self[0].from_port == 30000 && aws_vpc_security_group_ingress_rule.livekit_relay_self[0].to_port == 30255 && aws_vpc_security_group_ingress_rule.livekit_relay_self[0].ip_protocol == "udp"
    error_message = "The relay range is also open from LiveKit's own security group (in case the hairpin arrives from the private address)."
  }

  assert {
    condition     = aws_iam_role.livekit_instance[0].permissions_boundary == "arn:aws:iam::009960124252:policy/townsquare-workload-boundary" && aws_iam_role.livekit_execution[0].permissions_boundary == "arn:aws:iam::009960124252:policy/townsquare-workload-boundary"
    error_message = "LiveKit's roles carry the workload boundary (the apply role can't create them otherwise)."
  }

  assert {
    condition     = aws_secretsmanager_secret.livekit[0].name == "townsquare-production/livekit"
    error_message = "The secret is under townsquare-production/, which the plan role may read."
  }

  assert {
    condition = output.server_livekit_variables == {
      LIVEKIT_URL        = "wss://livekit.ottawaplaysbotc.com"
      LIVEKIT_API_KEY    = "(secret)"
      LIVEKIT_API_SECRET = "(secret)"
    }
    error_message = "The game server gets LIVEKIT_URL, and the key and secret from Secrets Manager."
  }

  assert {
    condition     = strcontains(aws_cloudfront_response_headers_policy.security.security_headers_config[0].content_security_policy[0].content_security_policy, "; connect-src 'self' wss://play.ottawaplaysbotc.com wss://livekit.ottawaplaysbotc.com https:; ")
    error_message = "connect-src allows LiveKit's signalling WebSocket."
  }

  assert {
    condition = alltrue([
      for d in ["default-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'"] :
      strcontains(aws_cloudfront_response_headers_policy.security.security_headers_config[0].content_security_policy[0].content_security_policy, d)
    ])
    error_message = "The rest of the CSP stays strict."
  }

  assert {
    condition = (
      strcontains(aws_cloudfront_response_headers_policy.security.security_headers_config[0].content_security_policy[0].content_security_policy, "; script-src 'self' 'wasm-unsafe-eval'; ")
      && !strcontains(aws_cloudfront_response_headers_policy.security.security_headers_config[0].content_security_policy[0].content_security_policy, " 'unsafe-eval'")
    )
    error_message = "script-src allows the bundle and compiling WebAssembly (RNNoise, #304), and never eval."
  }

  assert {
    condition     = one([for i in aws_cloudfront_response_headers_policy.security.custom_headers_config[0].items : i.value if i.header == "Permissions-Policy"]) == "camera=(self), microphone=(self), geolocation=(), payment=(), usb=()"
    error_message = "Permissions-Policy allows the microphone and camera for this origin only; everything else stays off."
  }

  assert {
    condition = length([
      for b in aws_cloudfront_distribution.main.ordered_cache_behavior : b
      if b.path_pattern == "/livekit/*" && b.target_origin_id == "game-server" && contains(b.allowed_methods, "POST") && b.cache_policy_id == data.aws_cloudfront_cache_policy.disabled.id
    ]) == 1
    error_message = "CloudFront sends /livekit/* (the webhook) to the ALB, uncached, POST allowed."
  }

  assert {
    condition     = toset(flatten([for c in aws_lb_listener_rule.from_cloudfront[0].condition : [for p in c.path_pattern : p.values]])) == toset(["/api/*", "/v2/*", "/livekit/*"])
    error_message = "The ALB forwards /livekit/* to the game server."
  }
}

run "idle_stops_livekit_keeps_its_address" {
  command = plan

  module {
    source = "./site"
  }

  variables {
    power = "idle"
  }

  assert {
    condition     = length(aws_instance.livekit) == 0 && length(aws_ecs_service.livekit) == 0 && length(aws_eip_association.livekit) == 0 && length(aws_volume_attachment.livekit_data) == 0 && length(data.aws_ssm_parameter.ecs_ami) == 0
    error_message = "idle: no LiveKit instance or service (no compute bills)."
  }

  assert {
    condition     = length(aws_eip.livekit) == 1 && length(aws_ebs_volume.livekit_data) == 1 && length(aws_secretsmanager_secret.livekit) == 1 && length(aws_secretsmanager_secret_version.livekit) == 1 && length(aws_ecs_task_definition.livekit) == 1
    error_message = "idle keeps the Elastic IP, the certificate volume, the secret and the task definition."
  }

  assert {
    condition     = output.livekit.running == false
    error_message = "The output says LiveKit isn't running (the workflows skip its health check)."
  }
}

run "off_stops_livekit_keeps_its_address" {
  command = plan

  module {
    source = "./site"
  }

  variables {
    power                        = "off"
    db_final_snapshot_identifier = "townsquare-production-power-off-20261216-153000"
  }

  assert {
    condition     = length(aws_instance.livekit) == 0 && length(aws_ecs_service.livekit) == 0 && length(aws_eip_association.livekit) == 0 && length(aws_volume_attachment.livekit_data) == 0
    error_message = "off: no LiveKit instance or service."
  }

  assert {
    condition     = length(aws_eip.livekit) == 1 && length(aws_ebs_volume.livekit_data) == 1 && length(aws_secretsmanager_secret.livekit) == 1 && length(aws_secretsmanager_secret_version.livekit) == 1 && length(random_password.livekit_api_key) == 1
    error_message = "off keeps the Elastic IP, the certificate volume, the secret and its value."
  }

  assert {
    condition     = length(aws_lb.main) == 0
    error_message = "off: no ALB either (LiveKit adds no load balancer)."
  }
}
