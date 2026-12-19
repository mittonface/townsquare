# CloudFront: one hostname for everything (ADR 0002, "Hosting").
#
#   default        -> private S3 bucket (the built app, dist/), through OAC
#   /avatars/*     -> the avatars bucket (avatars.tf), through OAC, cached
#   /api/*, /v2/*  -> the ALB, uncached, with cookies, Origin, query strings
#                     and the WebSocket upgrade passed through
#   /livekit/*     -> the ALB too (LiveKit's webhook), with voice only

resource "aws_s3_bucket" "app" {
  bucket = "${local.name}-app-${data.aws_caller_identity.current.account_id}"
  # only build output, redeployed from git; don't block terraform destroy
  force_destroy = true
}

resource "aws_s3_bucket_public_access_block" "app" {
  bucket                  = aws_s3_bucket.app.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "app" {
  bucket = aws_s3_bucket.app.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

# SSE-S3: the files are public through CloudFront anyway, and a KMS key would
# need its own policy for OAC.
# trivy:ignore:AVD-AWS-0132
resource "aws_s3_bucket_server_side_encryption_configuration" "app" {
  bucket = aws_s3_bucket.app.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# Overwritten and deleted files are kept for 30 days, to recover from a bad
# deploy. (Deploys never delete hashed assets: a browser still running the
# previous index.html may load them.)
resource "aws_s3_bucket_versioning" "app" {
  bucket = aws_s3_bucket.app.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "app" {
  bucket = aws_s3_bucket.app.id

  rule {
    id     = "expire-old-versions"
    status = "Enabled"
    filter {}

    noncurrent_version_expiration {
      noncurrent_days = 30
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }
}

data "aws_iam_policy_document" "app_bucket" {
  statement {
    sid       = "CloudFrontRead"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.app.arn}/*"]
    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.main.arn]
    }
  }

  statement {
    sid     = "DenyInsecureTransport"
    effect  = "Deny"
    actions = ["s3:*"]
    resources = [
      aws_s3_bucket.app.arn,
      "${aws_s3_bucket.app.arn}/*",
    ]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "app" {
  bucket = aws_s3_bucket.app.id
  policy = data.aws_iam_policy_document.app_bucket.json

  depends_on = [aws_s3_bucket_public_access_block.app]
}

# Signs CloudFront's requests to both buckets, this one and the avatars one
# (an OAC isn't tied to a bucket; each bucket's policy names the distribution).
resource "aws_cloudfront_origin_access_control" "app" {
  name                              = "${local.name}-app"
  description                       = "The app bucket"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

resource "aws_cloudfront_function" "spa_rewrite" {
  name    = "${local.name}-spa-rewrite"
  runtime = "cloudfront-js-2.0"
  comment = "SPA fallback: extensionless paths get index.html"
  publish = true
  code    = file("${path.module}/spa-rewrite.js")
}

data "aws_cloudfront_cache_policy" "optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_cache_policy" "disabled" {
  name = "Managed-CachingDisabled"
}

# Every viewer header (Cookie, Origin, Sec-WebSocket-*), every cookie and
# every query string, but not Host: the ALB's certificate is for the origin
# hostname. The server checks Origin, not Host.
data "aws_cloudfront_origin_request_policy" "all_viewer_except_host" {
  name = "Managed-AllViewerExceptHostHeader"
}

# --- Security headers ---------------------------------------------------------

locals {
  # index.html's inline scripts (none today), each allowed by its hash. If one
  # is added or changes, re-apply so the hash follows (infra/README.md).
  inline_script_hashes = [
    for script in regexall("(?s)<script>(.*?)</script>", file("${path.module}/../../index.html")) :
    "'sha256-${base64sha256(script[0])}'"
  ]

  content_security_policy = join("; ", [
    "default-src 'self'",
    # the app bundle, and any inline script of index.html by hash.
    # 'wasm-unsafe-eval' lets the page compile WebAssembly (only that: no
    # eval() or new Function()), for the enhanced noise suppression's RNNoise
    # (#304), whose AudioWorklet module is a same-origin file under 'self'
    join(" ", concat(["script-src 'self' 'wasm-unsafe-eval'"], local.inline_script_hashes)),
    # Google Fonts' stylesheet; Font Awesome and Vue set inline styles
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    # custom scripts can name character art on any HTTPS host
    "img-src 'self' data: blob: https:",
    "media-src 'self'",
    # the API and the WebSocket on this origin; custom scripts load from any
    # HTTPS URL (EditionModal), which also covers LiveKit's https:// checks; with voice, LiveKit's signalling WebSocket
    join(" ", concat(
      ["connect-src 'self' wss://${var.domain_name}"],
      local.livekit_enabled ? ["wss://${var.livekit_domain_name}"] : [],
      ["https:"],
    )),
    "manifest-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "upgrade-insecure-requests",
  ])
}

resource "aws_cloudfront_response_headers_policy" "security" {
  name    = "${local.name}-security-headers"
  comment = "HSTS, CSP and friends for the app and the API"

  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 63072000 # two years
      include_subdomains         = true
      preload                    = false
      override                   = true
    }

    content_security_policy {
      content_security_policy = local.content_security_policy
      override                = true
    }

    content_type_options {
      override = true
    }

    frame_options {
      frame_option = "DENY"
      override     = true
    }

    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
  }

  custom_headers_config {
    items {
      # the microphone and camera for this origin only, and only with voice (ADR 0001)
      header   = "Permissions-Policy"
      value    = "camera=${local.livekit_enabled ? "(self)" : "()"}, microphone=${local.livekit_enabled ? "(self)" : "()"}, geolocation=(), payment=(), usb=()"
      override = true
    }
    items {
      header   = "Cross-Origin-Opener-Policy"
      value    = "same-origin"
      override = true
    }
  }
}

# --- Distribution -------------------------------------------------------------

locals {
  s3_origin_id      = "app-bucket"
  avatars_origin_id = "avatars-bucket"
  alb_origin_id     = "game-server"
}

# No WAF (from about USD 6/month) or access logs yet: see "Security" in
# infra/README.md.
# trivy:ignore:AVD-AWS-0011
# trivy:ignore:AVD-AWS-0010
resource "aws_cloudfront_distribution" "main" {
  enabled             = true
  comment             = "${local.name}: app, /avatars, /api and /v2"
  aliases             = [var.domain_name]
  default_root_object = "index.html"
  price_class         = var.cloudfront_price_class
  http_version        = "http2and3"
  is_ipv6_enabled     = true

  origin {
    origin_id                = local.s3_origin_id
    domain_name              = aws_s3_bucket.app.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.app.id
  }

  origin {
    origin_id                = local.avatars_origin_id
    domain_name              = aws_s3_bucket.avatars.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.app.id
  }

  origin {
    origin_id   = local.alb_origin_id
    domain_name = var.origin_domain_name

    custom_origin_config {
      http_port                = 80
      https_port               = 443
      origin_protocol_policy   = "https-only"
      origin_ssl_protocols     = ["TLSv1.2"]
      origin_read_timeout      = 60
      origin_keepalive_timeout = 60
    }

    custom_header {
      name  = local.origin_verify_header
      value = random_password.origin_verify.result
    }
  }

  # The app. index.html is uploaded with Cache-Control: no-cache and hashed
  # assets as immutable, so CachingOptimized follows the deploy's headers.
  default_cache_behavior {
    target_origin_id           = local.s3_origin_id
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD", "OPTIONS"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.optimized.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.spa_rewrite.arn
    }
  }

  # Custom avatars (avatars.tf): the path is the object's key. The server
  # uploads them immutable (content-hashed keys), so CachingOptimized keeps
  # them. No SPA rewrite, so a missing one is S3's 403, not index.html; and
  # WebP is already compressed.
  ordered_cache_behavior {
    path_pattern               = "/avatars/*"
    target_origin_id           = local.avatars_origin_id
    viewer_protocol_policy     = "redirect-to-https"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = false
    cache_policy_id            = data.aws_cloudfront_cache_policy.optimized.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id
  }

  # The accounts API
  ordered_cache_behavior {
    path_pattern               = "/api/*"
    target_origin_id           = local.alb_origin_id
    viewer_protocol_policy     = "https-only"
    allowed_methods            = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = true
    cache_policy_id            = data.aws_cloudfront_cache_policy.disabled.id
    origin_request_policy_id   = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id
  }

  # The engine protocol over WebSockets (CloudFront upgrades the connection
  # when the request carries Upgrade: websocket)
  ordered_cache_behavior {
    path_pattern               = "/v2/*"
    target_origin_id           = local.alb_origin_id
    viewer_protocol_policy     = "https-only"
    allowed_methods            = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods             = ["GET", "HEAD"]
    compress                   = false
    cache_policy_id            = data.aws_cloudfront_cache_policy.disabled.id
    origin_request_policy_id   = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id
  }

  # LiveKit's webhook (livekit.tf), with voice only: POSTs signed with the
  # API key, which the server verifies
  dynamic "ordered_cache_behavior" {
    for_each = local.livekit_enabled ? ["/livekit/*"] : []
    content {
      path_pattern               = ordered_cache_behavior.value
      target_origin_id           = local.alb_origin_id
      viewer_protocol_policy     = "https-only"
      allowed_methods            = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
      cached_methods             = ["GET", "HEAD"]
      compress                   = false
      cache_policy_id            = data.aws_cloudfront_cache_policy.disabled.id
      origin_request_policy_id   = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id
      response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id
    }
  }

  # Power idle and off (infra/README.md): no ALB, and play-origin has no DNS
  # record, so CloudFront can't reach the origin and answers 502 (504 when it
  # times out). Show closed.html from the bucket instead of CloudFront's own
  # error page, with the same status, so the app (src/account/api.ts) still
  # sees "down". Cached for 10 seconds only, so the site comes back promptly.
  #
  # Not 503: the server answers 503 JSON itself ("busy", "accounts
  # unavailable"), which the app reads. CloudFront's error pages apply to
  # every behaviour, but the bucket never answers 502 or 504, so the app's
  # own routing is untouched.
  dynamic "custom_error_response" {
    for_each = [502, 504]
    content {
      error_code            = custom_error_response.value
      response_code         = custom_error_response.value
      response_page_path    = "/closed.html"
      error_caching_min_ttl = 10
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = var.app_certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
}
