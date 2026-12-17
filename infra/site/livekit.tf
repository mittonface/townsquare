# Self-hosted LiveKit for voice chat (#38, ADR 0001; infra/README.md,
# "Voice (LiveKit)"). Only with livekit_enabled.
#
#   browser --WSS 443--> livekit.<domain> --+
#   browser --TURN/TLS 443--> turn.<domain> -+-> Elastic IP -> one instance
#   browser --UDP 7882 / TCP 7881 (media)----+   (ECS, EC2 launch type, host
#                                                 network): Caddy + LiveKit
#   LiveKit --POST /livekit/webhook--> CloudFront -> ALB -> game server
#   game server --HTTPS (RoomService API)--> livekit.<domain>
#
# Why EC2 and not Fargate: WebRTC advertises the server's public address in
# its ICE candidates, so it needs a fixed one (the Elastic IP, which the DNS
# records also point at). A Fargate task gets a new public IP on every start
# and can't take an Elastic IP; it also can't raise the kernel's UDP buffer
# sizes (LiveKit warns below 5 MB). An NLB would fix the address but costs
# about USD 20/month on its own, more than the instance.
#
# TLS: Caddy (LiveKit's layer4 build) owns 443 and routes by SNI: livekit.*
# to LiveKit's signalling (7880), turn.* to its TURN/TLS listener (5349,
# with a PROXY protocol header so TURN sees the client's address). Let's
# Encrypt certificates via HTTP-01 on port 80, kept on a small EBS volume
# that outlives the instance, so power cycling never re-issues them (Let's
# Encrypt allows 5 duplicate certificates a week).
#
# Power (infra/README.md, "Power modes"): only `on` has the instance and the
# ECS service. idle and off destroy both; the Elastic IP, the certificate
# volume, the secret, the security group, the task definition and the DNS
# records stay, so `on` brings LiveKit back at the same address.

locals {
  livekit_url       = "wss://${var.livekit_domain_name}"
  livekit_service   = "livekit"
  livekit_data_path = "/mnt/livekit-data"
  livekit_webhook   = "https://${var.domain_name}/livekit/webhook"

  # Pinned by digest (multi-arch indexes; the instance pulls arm64). To
  # upgrade, replace both tag and digest, and read LiveKit's release notes.
  livekit_image = "livekit/livekit-server:v1.14.1@sha256:d5156d09b1053fd51a11d4cb568031185813044ea6a93a19363705fa270b1b3c"
  caddy_image   = "livekit/caddyl4:v2.11.3@sha256:9dd090159a6042a907dbff0ce9dda27a21d2a559dc7b03b60a8e6b1b60b8348e"

  # TURN relay ports (see aws_vpc_security_group_ingress_rule.livekit_relay).
  # Every browser allocates a relay for each peer connection (LiveKit uses
  # two, publish and subscribe) whether or not it ends up using it, and a
  # reconnect leaves the old allocation until it expires (10 minutes). 256
  # ports cover ~20 players and spectators with several reconnects each
  # (20 x 2 x 4 = 160) with room to spare; LiveKit caps one user at 24.
  turn_relay_ports = { start = 30000, end = 30255 }

  livekit_ports = {
    https     = { protocol = "tcp", port = 443, why = "WSS signalling and TURN/TLS (Caddy, by SNI)" }
    http      = { protocol = "tcp", port = 80, why = "Lets Encrypt HTTP-01 challenges (Caddy)" }
    ice_tcp   = { protocol = "tcp", port = 7881, why = "WebRTC media over TCP (ICE)" }
    media_udp = { protocol = "udp", port = 7882, why = "WebRTC media, single UDP port" }
  }
}

# --- What stays in every power mode -----------------------------------------

# The address browsers and the DNS records use. Billed like any public IPv4
# address (USD 3.65/month), attached or not.
resource "aws_eip" "livekit" {
  count  = local.livekit_enabled ? 1 : 0
  domain = "vpc"
  tags   = { Name = "${local.name}-livekit" }
}

# Caddy's data directory (ACME account and certificates). In the first public
# subnet's availability zone, where the instance runs.
resource "aws_ebs_volume" "livekit_data" {
  count = local.livekit_enabled ? 1 : 0

  availability_zone = aws_subnet.public[0].availability_zone
  size              = 1
  type              = "gp3"
  encrypted         = true

  tags = { Name = "${local.name}-livekit-data" }
}

# The API key isn't secret (every token carries it, and LiveKit's config
# names it for webhooks), so it stays in the state. The API secret is
# ephemeral and write-only, like the database password (database.tf): a new
# value on every run, written to the secret only when the secret version is
# created or livekit_secret_version changes.
resource "random_password" "livekit_api_key" {
  count   = local.livekit_enabled ? 1 : 0
  length  = 16
  special = false
}

locals {
  # Bump to issue a new API secret. LiveKit's task definition carries the
  # secret's version id, so the same apply rolls LiveKit; the deploy rolls
  # the game server.
  livekit_secret_version = 1
}

ephemeral "random_password" "livekit_api_secret" {
  count   = local.livekit_enabled ? 1 : 0
  length  = 48
  special = false
}

# One secret, three keys: api_key and api_secret for the game server, keys
# ("key: secret") for LiveKit's LIVEKIT_KEYS.
resource "aws_secretsmanager_secret" "livekit" {
  count = local.livekit_enabled ? 1 : 0

  name                    = "${local.name}/livekit"
  description             = "LiveKit API key and secret (LiveKit and the game server)"
  recovery_window_in_days = 7
}

resource "aws_secretsmanager_secret_version" "livekit" {
  count = local.livekit_enabled ? 1 : 0

  secret_id = aws_secretsmanager_secret.livekit[0].id
  secret_string_wo = jsonencode({
    api_key    = random_password.livekit_api_key[0].result
    api_secret = ephemeral.random_password.livekit_api_secret[0].result
    keys       = "${random_password.livekit_api_key[0].result}: ${ephemeral.random_password.livekit_api_secret[0].result}"
  })
  secret_string_wo_version = local.livekit_secret_version
}

resource "aws_cloudwatch_log_group" "livekit" {
  count             = local.livekit_enabled ? 1 : 0
  name              = "/ecs/${local.name}/livekit"
  retention_in_days = var.log_retention_days
}

# --- Security group -----------------------------------------------------------

resource "aws_security_group" "livekit" {
  count = local.livekit_enabled ? 1 : 0

  name        = "${local.name}-livekit"
  description = "LiveKit: HTTPS, ACME HTTP-01, WebRTC media"
  vpc_id      = aws_vpc.main.id

  tags = { Name = "${local.name}-livekit" }
}

# Browsers connect from anywhere.
# trivy:ignore:AVD-AWS-0107
resource "aws_vpc_security_group_ingress_rule" "livekit" {
  for_each = local.livekit_enabled ? local.livekit_ports : {}

  security_group_id = aws_security_group.livekit[0].id
  description       = each.value.why
  ip_protocol       = each.value.protocol
  from_port         = each.value.port
  to_port           = each.value.port
  cidr_ipv4         = "0.0.0.0/0"
}

# TURN/TLS: a browser on an HTTPS-only network gets a relay port on the
# Elastic IP, and LiveKit's SFU (on this same instance) sends that browser's
# media to it. The SFU addresses the Elastic IP, so those packets leave
# through the internet gateway and come back in with the Elastic IP as their
# source (AWS hairpins an instance's traffic to its own public address
# through the gateway, translating the source to that address). So the relay
# range is open to the Elastic IP only: nobody else can send to a relay
# port, which LiveKit would refuse anyway (only its own media ports may be
# TURN peers on this host).
resource "aws_vpc_security_group_ingress_rule" "livekit_relay" {
  count = local.livekit_enabled ? 1 : 0

  security_group_id = aws_security_group.livekit[0].id
  description       = "TURN relay ports, from LiveKit itself (hairpin via the EIP)"
  ip_protocol       = "udp"
  from_port         = local.turn_relay_ports.start
  to_port           = local.turn_relay_ports.end
  cidr_ipv4         = "${aws_eip.livekit[0].public_ip}/32"
}

# Belt and braces: the same ports from this security group itself, in case
# the hairpinned packets ever arrive with the instance's private address
# instead. Free, and still admits only LiveKit's own instance.
resource "aws_vpc_security_group_ingress_rule" "livekit_relay_self" {
  count = local.livekit_enabled ? 1 : 0

  security_group_id            = aws_security_group.livekit[0].id
  description                  = "TURN relay ports, from LiveKit itself (private path)"
  ip_protocol                  = "udp"
  from_port                    = local.turn_relay_ports.start
  to_port                      = local.turn_relay_ports.end
  referenced_security_group_id = aws_security_group.livekit[0].id
}

# Media goes back to each browser's own address and port (UDP and TCP), and
# the instance reaches Docker Hub, ECS and Let's Encrypt.
# trivy:ignore:AVD-AWS-0104
resource "aws_vpc_security_group_egress_rule" "livekit" {
  count = local.livekit_enabled ? 1 : 0

  security_group_id = aws_security_group.livekit[0].id
  description       = "Media to browsers; images, ECS, ACME"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

# --- IAM ----------------------------------------------------------------------

data "aws_iam_policy_document" "ec2_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

# The instance. Containers on the host network can reach the instance
# metadata service (IMDSv2 is required, but a hop limit can't stop them), and
# so this role: it gets only what the ECS agent needs, on this cluster. No
# logs (the execution role writes them, below), no ECR (both images come from
# Docker Hub), no SSM (no shell: see infra/README.md for the system log), no
# ec2:DescribeTags or ecs:CreateCluster (unused: the cluster is named in
# ecs.config, and instance tags aren't propagated).
resource "aws_iam_role" "livekit_instance" {
  count = local.livekit_enabled ? 1 : 0

  name                 = "${local.name}-livekit-instance"
  assume_role_policy   = data.aws_iam_policy_document.ec2_assume.json
  permissions_boundary = var.permissions_boundary_arn
}

locals {
  livekit_cluster_arn            = "arn:${data.aws_partition.current.partition}:ecs:${var.region}:${data.aws_caller_identity.current.account_id}:cluster/${aws_ecs_cluster.main.name}"
  livekit_container_instance_arn = "arn:${data.aws_partition.current.partition}:ecs:${var.region}:${data.aws_caller_identity.current.account_id}:container-instance/${aws_ecs_cluster.main.name}/*"
}

data "aws_iam_policy_document" "livekit_instance" {
  count = local.livekit_enabled ? 1 : 0

  # registering, and reporting task and container state, take the cluster;
  # polling for work and telemetry take the container instance (only ones
  # in this cluster)
  statement {
    sid = "EcsAgent"
    actions = [
      "ecs:DeregisterContainerInstance",
      "ecs:Poll",
      "ecs:RegisterContainerInstance",
      "ecs:StartTelemetrySession",
      "ecs:SubmitAttachmentStateChanges",
      "ecs:SubmitContainerStateChange",
      "ecs:SubmitTaskStateChange",
      "ecs:UpdateContainerInstancesState",
    ]
    resources = [local.livekit_cluster_arn, local.livekit_container_instance_arn]
  }

  # finding the endpoint to poll has no resource type
  statement {
    sid       = "EcsAgentDiscover"
    actions   = ["ecs:DiscoverPollEndpoint"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "livekit_instance" {
  count = local.livekit_enabled ? 1 : 0

  name   = "ecs-agent"
  role   = aws_iam_role.livekit_instance[0].id
  policy = data.aws_iam_policy_document.livekit_instance[0].json
}

resource "aws_iam_instance_profile" "livekit" {
  count = local.livekit_enabled ? 1 : 0

  name = "${local.name}-livekit"
  role = aws_iam_role.livekit_instance[0].name
}

# ECS starting the task, with credentials the ECS agent gets for it (not the
# instance role's): the LiveKit secret, and the containers' logs. The ECS
# AMI's agent hands the awslogs driver this role's credentials
# (ECS_ENABLE_AWSLOGS_EXECUTIONROLE_OVERRIDE, on by default). No ECR: both
# images come from Docker Hub.
resource "aws_iam_role" "livekit_execution" {
  count = local.livekit_enabled ? 1 : 0

  name                 = "${local.name}-livekit-execution"
  assume_role_policy   = data.aws_iam_policy_document.ecs_tasks_assume.json
  permissions_boundary = var.permissions_boundary_arn
}

data "aws_iam_policy_document" "livekit_execution_secrets" {
  count = local.livekit_enabled ? 1 : 0

  statement {
    sid       = "Secret"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [aws_secretsmanager_secret.livekit[0].arn]
  }

  # the log group already exists (Terraform's), so no CreateLogGroup
  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["arn:${data.aws_partition.current.partition}:logs:${var.region}:${data.aws_caller_identity.current.account_id}:log-group:${aws_cloudwatch_log_group.livekit[0].name}:*"]
  }
}

resource "aws_iam_role_policy" "livekit_execution_secrets" {
  count = local.livekit_enabled ? 1 : 0

  name   = "livekit-secret-and-logs"
  role   = aws_iam_role.livekit_execution[0].id
  policy = data.aws_iam_policy_document.livekit_execution_secrets[0].json
}

# --- Task definition (stays in every mode) -----------------------------------

locals {
  # LIVEKIT_CONFIG: the whole config file. The keys come from the secret
  # (LIVEKIT_KEYS); the webhook names the key it signs with, which isn't
  # secret (every token carries it).
  livekit_config = local.livekit_enabled ? yamlencode({
    port      = 7880
    log_level = "info"
    rtc = {
      tcp_port        = 7881
      udp_port        = 7882
      use_external_ip = false
    }
    turn = {
      enabled  = true
      domain   = var.turn_domain_name
      tls_port = 5349
      udp_port = 0
      # default 30000-40000; only these are open (from the Elastic IP)
      relay_range_start = local.turn_relay_ports.start
      relay_range_end   = local.turn_relay_ports.end
      external_tls      = true
      # Caddy terminates TLS and sends a PROXY header: TURN then sees the
      # client's address, not 127.0.0.1 (which Firefox rejects)
      proxy_protocol               = true
      proxy_protocol_trusted_cidrs = ["127.0.0.0/8"]
    }
    webhook = {
      api_key = random_password.livekit_api_key[0].result
      urls    = [local.livekit_webhook]
    }
  }) : ""

  # Caddy's JSON config (LiveKit's own layer4 layout): SNI routing on 443,
  # certificates for both names over HTTP-01 on 80 (TLS-ALPN can't work:
  # the layer4 server owns 443).
  caddy_config = jsonencode({
    logging = { logs = { default = { level = "INFO" } } }
    storage = { module = "file_system", root = "/data" }
    apps = {
      tls = {
        certificates = { automate = [var.livekit_domain_name, var.turn_domain_name] }
        automation = {
          policies = [{
            subjects = [var.livekit_domain_name, var.turn_domain_name]
            issuers = [{
              module     = "acme"
              challenges = { "tls-alpn" = { disabled = true } }
            }]
          }]
        }
      }
      layer4 = {
        servers = {
          main = {
            listen = [":443"]
            routes = [
              {
                match = [{ tls = { sni = [var.turn_domain_name] } }]
                handle = [
                  { handler = "tls" },
                  { handler = "proxy", proxy_protocol = "v2", upstreams = [{ dial = ["127.0.0.1:5349"] }] },
                ]
              },
              {
                match = [{ tls = { sni = [var.livekit_domain_name] } }]
                handle = [
                  { handler = "tls", connection_policies = [{ alpn = ["http/1.1"] }] },
                  { handler = "proxy", upstreams = [{ dial = ["127.0.0.1:7880"] }] },
                ]
              },
            ]
          }
        }
      }
    }
  })
}

# Host networking: LiveKit binds the instance's own ports, so the media
# ports need no Docker NAT. One task per instance.
resource "aws_ecs_task_definition" "livekit" {
  count = local.livekit_enabled ? 1 : 0

  family                   = "${local.name}-livekit"
  requires_compatibilities = ["EC2"]
  network_mode             = "host"
  execution_role_arn       = aws_iam_role.livekit_execution[0].arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64"
  }

  volume {
    name      = "caddy-data"
    host_path = "${local.livekit_data_path}/caddy"
  }

  container_definitions = jsonencode([
    {
      name              = "livekit"
      image             = local.livekit_image
      essential         = true
      memoryReservation = 512
      # the address LiveKit puts in its ICE candidates
      command = ["--node-ip", aws_eip.livekit[0].public_ip]
      environment = [
        { name = "LIVEKIT_CONFIG", value = local.livekit_config },
        # Unused by LiveKit. LIVEKIT_KEYS is read only when a task starts,
        # so a new secret version (a new API secret) makes a new revision
        # here, and the apply rolls LiveKit onto it.
        { name = "LIVEKIT_KEYS_VERSION", value = aws_secretsmanager_secret_version.livekit[0].version_id },
      ]
      secrets     = [{ name = "LIVEKIT_KEYS", valueFrom = "${aws_secretsmanager_secret.livekit[0].arn}:keys::" }]
      ulimits     = [{ name = "nofile", softLimit = 65536, hardLimit = 65536 }]
      stopTimeout = 30
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.livekit[0].name
          awslogs-region        = var.region
          awslogs-stream-prefix = "livekit"
        }
      }
    },
    {
      name              = "caddy"
      image             = local.caddy_image
      essential         = true
      memoryReservation = 64
      # the image's entrypoint is caddy; write the config first
      entryPoint  = ["/bin/sh", "-c"]
      command     = ["printf '%s' \"$CADDY_CONFIG\" > /tmp/caddy.json && exec /bin/caddy run --config /tmp/caddy.json"]
      environment = [{ name = "CADDY_CONFIG", value = local.caddy_config }]
      mountPoints = [{ sourceVolume = "caddy-data", containerPath = "/data" }]
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.livekit[0].name
          awslogs-region        = var.region
          awslogs-stream-prefix = "caddy"
        }
      }
    },
  ])

  depends_on = [aws_secretsmanager_secret_version.livekit]
}

# --- Compute: only while power is on ------------------------------------------

# The ECS-optimised Amazon Linux 2023 AMI for ARM64. Read when the instance
# is created (power on); ignore_changes below keeps a new release from
# replacing a running instance, so each power cycle picks up the newest.
data "aws_ssm_parameter" "ecs_ami" {
  count = local.livekit_running ? 1 : 0
  name  = "/aws/service/ecs/optimized-ami/amazon-linux-2023/arm64/recommended/image_id"
}

resource "aws_instance" "livekit" {
  count = local.livekit_running ? 1 : 0

  ami                    = data.aws_ssm_parameter.ecs_ami[0].insecure_value
  instance_type          = var.livekit_instance_type
  subnet_id              = aws_subnet.public[0].id
  vpc_security_group_ids = [aws_security_group.livekit[0].id]
  iam_instance_profile   = aws_iam_instance_profile.livekit[0].name
  # a temporary address until the Elastic IP is associated (seconds later),
  # so booting never waits for it
  associate_public_ip_address = true

  user_data_replace_on_change = true
  user_data = templatefile("${path.module}/livekit-user-data.sh.tftpl", {
    cluster   = aws_ecs_cluster.main.name
    volume_id = aws_ebs_volume.livekit_data[0].id
    data_path = local.livekit_data_path
  })

  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }

  root_block_device {
    volume_type = "gp3"
    volume_size = 30 # the ECS AMI's minimum
    encrypted   = true
    # not volume_tags: that would also claim the data volume's tags (#174)
    tags = { Name = "${local.name}-livekit-root" }
  }

  tags = { Name = "${local.name}-livekit" }

  lifecycle {
    ignore_changes = [ami]
  }

  # the ECS agent registers with this as soon as it boots
  depends_on = [aws_iam_role_policy.livekit_instance]
}

resource "aws_eip_association" "livekit" {
  count = local.livekit_running ? 1 : 0

  allocation_id = aws_eip.livekit[0].id
  instance_id   = aws_instance.livekit[0].id
}

resource "aws_volume_attachment" "livekit_data" {
  count = local.livekit_running ? 1 : 0

  device_name = "/dev/sdf"
  volume_id   = aws_ebs_volume.livekit_data[0].id
  instance_id = aws_instance.livekit[0].id
  # power idle/off: stop the instance (unmounting cleanly) before detaching
  stop_instance_before_detaching = true
}

# Terraform owns the revision: a config or image change here rolls LiveKit
# on the next apply (deploy). One task, on the one instance; a roll stops
# the old task before starting the new one (they share the ports).
resource "aws_ecs_service" "livekit" {
  count = local.livekit_running ? 1 : 0

  name            = local.livekit_service
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.livekit[0].arn
  desired_count   = 1
  launch_type     = "EC2"
  propagate_tags  = "SERVICE"

  deployment_minimum_healthy_percent = 0
  deployment_maximum_percent         = 100
  # No circuit breaker: on power on the service exists a minute or two
  # before the instance registers, and a rollback has nothing to go back to.
  # The Deploy and Power workflows wait for LiveKit's health instead.

  # destroyed first (power idle/off), created last (on)
  depends_on = [aws_eip_association.livekit, aws_volume_attachment.livekit_data]
}
