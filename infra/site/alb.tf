# Application Load Balancer in front of the game server. Only CloudFront can
# use it, twice over:
#
#   - its security group admits only CloudFront's origin-facing prefix list;
#   - the listener forwards only requests carrying the secret X-Origin-Verify
#     header that the distribution adds; everything else gets 403. (The
#     prefix list alone would let any CloudFront distribution, someone
#     else's included, reach it.)
#
# Power (infra/README.md): idle keeps the ALB but answers the app's paths
# with a 503 "offline" JSON instead of forwarding; off destroys the ALB, its
# listener, rule and target group (they bill by the hour). The security
# group and the secret header stay.

locals {
  server_port          = 8001
  origin_verify_header = "X-Origin-Verify"
}

resource "random_password" "origin_verify" {
  length  = 48
  special = false
}

# Public, because CloudFront needs a public origin; the security group and the
# secret header keep everyone else out (see above).
# trivy:ignore:AVD-AWS-0053
resource "aws_lb" "main" {
  count = local.alb_enabled ? 1 : 0

  name               = local.name
  load_balancer_type = "application"
  internal           = false
  subnets            = aws_subnet.public[*].id
  security_groups    = [aws_security_group.alb.id]

  # WebSockets: sockets stay open through quiet stretches (the server also
  # pings every 30 s)
  idle_timeout               = 3600
  drop_invalid_header_fields = true
  # lifted while switching off (see local.releasing)
  enable_deletion_protection = var.deletion_protection && !local.releasing
}

resource "aws_lb_target_group" "server" {
  count = local.alb_enabled ? 1 : 0

  name        = "${local.name}-server"
  vpc_id      = aws_vpc.main.id
  target_type = "ip"
  port        = local.server_port
  # The server speaks TLS with a self-signed certificate (server/Dockerfile);
  # an ALB encrypts to HTTPS targets but doesn't verify their certificates.
  protocol         = "HTTPS"
  protocol_version = "HTTP1"

  # Graceful deregistration: on a deploy the old task stops getting new
  # connections, then ECS sends SIGTERM and the server closes its sockets
  # with 1001, so clients reconnect to the new task. Kept short, so two tasks
  # don't both hold a session for long.
  deregistration_delay = 30

  health_check {
    path                = "/healthz"
    protocol            = "HTTPS"
    matcher             = "200"
    interval            = 15
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }
}

resource "aws_lb_listener" "https" {
  count = local.alb_enabled ? 1 : 0

  load_balancer_arn = aws_lb.main[0].arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.origin_certificate_arn

  default_action {
    type = "fixed-response"
    fixed_response {
      content_type = "text/plain"
      message_body = "Forbidden"
      status_code  = "403"
    }
  }
}

resource "aws_lb_listener_rule" "from_cloudfront" {
  count = local.alb_enabled ? 1 : 0

  listener_arn = aws_lb_listener.https[0].arn
  priority     = 10

  condition {
    http_header {
      http_header_name = local.origin_verify_header
      values           = [random_password.origin_verify.result]
    }
  }

  # CloudFront only sends these paths here; anything else is refused.
  # /livekit/*: LiveKit's webhook (POST /livekit/webhook), with voice only.
  condition {
    path_pattern {
      values = concat(["/api/*", "/v2/*"], local.livekit_enabled ? ["/livekit/*"] : [])
    }
  }

  # idle: no tasks, so say why instead of the ALB's own 503 page. The app
  # reads the JSON (src/account/api.ts), like the server's own errors.
  dynamic "action" {
    for_each = local.server_running ? [] : [1]
    content {
      type = "fixed-response"
      fixed_response {
        content_type = "application/json"
        message_body = jsonencode({ error = "offline", message = "Live games are offline right now" })
        status_code  = "503"
      }
    }
  }

  dynamic "action" {
    for_each = local.server_running ? [1] : []
    content {
      type             = "forward"
      target_group_arn = aws_lb_target_group.server[0].arn
    }
  }
}
