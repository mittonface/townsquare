terraform {
  # 1.10: S3 native state locking (use_lockfile). 1.11: write-only arguments,
  # which keep secrets out of the state (site/database.tf). The workflows pin
  # the version in .github/production.env.
  required_version = ">= 1.11"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    random = {
      source = "hashicorp/random"
      # 3.7: ephemeral random_password
      version = "~> 3.7"
    }
    # Optional DNS automation (dns.tf). Configured, but unused, when
    # cloudflare_zone_id is empty.
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.30"
    }
  }

  # Partial configuration: the workflows pass the bucket (the bootstrap
  # stack's StateBucket output) with -backend-config. See backend.hcl.example.
  backend "s3" {}
}

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project     = "townsquare"
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}

# CloudFront only takes certificates from us-east-1.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"

  default_tags {
    tags = {
      Project     = "townsquare"
      Environment = var.environment
      ManagedBy   = "terraform"
    }
  }
}

# null, not "", when unset: the provider then makes no API call at all, and
# plans without Cloudflare work with no token.
provider "cloudflare" {
  api_token = var.cloudflare_api_token != "" ? var.cloudflare_api_token : null
}

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}
