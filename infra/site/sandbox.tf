# The bot sandbox's allow-list (#248): SANDBOX_ACCOUNTS, the account ids
# that may host sandbox games (server/README.md, "Sandbox games and bots").
# Its value comes from the SANDBOX_ACCOUNTS GitHub secret (the workflows pass
# it as TF_VAR_sandbox_accounts), never from the repository. It reaches
# Secrets Manager through a write-only argument, so it is in no state or
# plan; the version is derived from the value, so a new value is written on
# the next apply and the deploy's roll gives the server it. Empty: nobody
# ("none", since a secret can't be empty).

variable "sandbox_accounts" {
  type      = string
  default   = ""
  sensitive = true
  nullable  = false
}

locals {
  sandbox_accounts = trimspace(var.sandbox_accounts) == "" ? "none" : trimspace(var.sandbox_accounts)
}

resource "aws_secretsmanager_secret" "sandbox_accounts" {
  name                    = "${local.name}/sandbox-accounts"
  description             = "SANDBOX_ACCOUNTS: account ids that may host sandbox games with bots (#248)"
  recovery_window_in_days = 7
}

resource "aws_secretsmanager_secret_version" "sandbox_accounts" {
  secret_id        = aws_secretsmanager_secret.sandbox_accounts.id
  secret_string_wo = local.sandbox_accounts
  # a new value, a new version (a number from its hash: only that is stored)
  secret_string_wo_version = parseint(substr(sha256(local.sandbox_accounts), 0, 8), 16)
}
