# Custom avatars (#150): images players upload, which the game server writes
# to a private bucket as avatars/<32 hex>.webp and avatars/<32 hex>-still.webp.
# Browsers load them from the site's own origin, https://<domain>/avatars/...,
# through CloudFront's /avatars/* behaviour (cdn.tf), so the CSP's img-src
# 'self' covers them. Built-in avatars ship with the app (/static/avatars/),
# not here.
#
# User data: the bucket exists in every power mode (not gated on var.power),
# and nothing in the app's deploy touches it (that syncs the app bucket).

# Not versioned: see the lifecycle rule below.
# trivy:ignore:AVD-AWS-0090
resource "aws_s3_bucket" "avatars" {
  bucket = "${local.name}-avatars-${data.aws_caller_identity.current.account_id}"
  # No force_destroy: uploads can't be rebuilt from git, so terraform destroy
  # stops at a non-empty bucket rather than delete them. Power modes never
  # destroy it; to tear the site down, empty it first (infra/README.md,
  # "Teardown").
}

resource "aws_s3_bucket_public_access_block" "avatars" {
  bucket                  = aws_s3_bucket.avatars.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "avatars" {
  bucket = aws_s3_bucket.avatars.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

# SSE-S3: the images are public through CloudFront anyway, and a KMS key would
# need its own policy for OAC.
# trivy:ignore:AVD-AWS-0132
resource "aws_s3_bucket_server_side_encryption_configuration" "avatars" {
  bucket = aws_s3_bucket.avatars.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# No versioning: keys are content hashes, so an object is never overwritten
# with different bytes, and the server deletes one only when nobody uses it
# any more (a replaced avatar, a deleted account). Keeping old versions would
# only keep images people asked to be rid of.
resource "aws_s3_bucket_lifecycle_configuration" "avatars" {
  bucket = aws_s3_bucket.avatars.id

  rule {
    id     = "abort-incomplete-uploads"
    status = "Enabled"
    filter {}

    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }
}

data "aws_iam_policy_document" "avatars_bucket" {
  # only the avatars/ prefix, which is all the server writes
  statement {
    sid       = "CloudFrontRead"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.avatars.arn}/avatars/*"]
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
      aws_s3_bucket.avatars.arn,
      "${aws_s3_bucket.avatars.arn}/*",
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

resource "aws_s3_bucket_policy" "avatars" {
  bucket = aws_s3_bucket.avatars.id
  policy = data.aws_iam_policy_document.avatars_bucket.json

  depends_on = [aws_s3_bucket_public_access_block.avatars]
}
