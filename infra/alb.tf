# Application Load Balancer in front of the game server. Only CloudFront can
# use it, twice over:
#
#   - its security group admits only CloudFront's origin-facing prefix list;
#   - the listener forwards only requests carrying the secret X-Origin-Verify
#     header that the distribution adds; everything else gets 403. (The
#     prefix list alone would let any CloudFront distribution, someone
#     else's included, reach it.)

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
  name               = local.name
  load_balancer_type = "application"
  internal           = false
  subnets            = aws_subnet.public[*].id
  security_groups    = [aws_security_group.alb.id]

  # WebSockets: sockets stay open through quiet stretches (the server also
  # pings every 30 s)
  idle_timeout               = 3600
  drop_invalid_header_fields = true
  enable_deletion_protection = var.deletion_protection
}

resource "aws_lb_target_group" "server" {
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
  load_balancer_arn = aws_lb.main.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = aws_acm_certificate_validation.origin.certificate_arn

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
  listener_arn = aws_lb_listener.https.arn
  priority     = 10

  condition {
    http_header {
      http_header_name = local.origin_verify_header
      values           = [random_password.origin_verify.result]
    }
  }

  # CloudFront only sends these paths here; anything else is refused
  condition {
    path_pattern {
      values = ["/api/*", "/v2/*"]
    }
  }

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.server.arn
  }
}
