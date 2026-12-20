# RDS Postgres 17 (ADR 0002): one small Graviton instance in the private
# subnets, reachable only from the game server's security group.
#
# Power (infra/README.md): idle stops it (the Power workflow; Terraform
# can't), off deletes it after a final snapshot, and on restores it from the
# latest such snapshot under the same identifier, so its address stays the
# same. The subnet and parameter groups, the log group and the secrets stay
# in every mode.
#
# No secret is in the Terraform state (#170): the passwords are ephemeral
# (generated for one run, stored nowhere) and reach RDS and Secrets Manager
# through write-only arguments, which are sent only when the resource is
# created or its *_version changes. So each value is written once, then left
# alone. The plan role (bootstrap stack) can read the state, but not Secrets
# Manager. infra/README.md, "Security model".

resource "aws_db_subnet_group" "main" {
  name       = local.name
  subnet_ids = aws_subnet.private[*].id
}

resource "aws_db_parameter_group" "main" {
  name   = "${local.name}-postgres17"
  family = "postgres17"

  # The default on 17 already; stated so nobody turns it off. A static
  # parameter: AWS doesn't record the default as user-set, and the provider
  # reads it back as pending-reboot, so "immediate" (the provider's default)
  # showed a change in every plan (#171). No effect on the database.
  parameter {
    name         = "rds.force_ssl"
    value        = "1"
    apply_method = "pending-reboot"
  }

  parameter {
    name  = "log_min_duration_statement"
    value = "1000"
  }
}

locals {
  # Bump to set a new database password: one apply writes it to RDS and to
  # DATABASE_URL, and the deploy's roll picks it up. Also the fix if the two
  # ever disagree (an apply that failed between the two writes; the server
  # then logs "password authentication failed").
  db_password_version = 1
}

# A new value on every run, stored nowhere: RDS and DATABASE_URL take it only
# when they are written (created, or db_password_version changed), in the
# same apply. Power coming back on is such a write: the restored instance and
# DATABASE_URL get a fresh password together. Letters and digits only, so it
# can sit in DATABASE_URL unescaped.
ephemeral "random_password" "db" {
  length  = 40
  special = false
}

resource "aws_db_instance" "main" {
  count = local.db_enabled ? 1 : 0

  identifier = local.name
  engine     = "postgres"
  # A restore keeps the snapshot's version: "17" would make the provider ask
  # RDS to modify the version straight after.
  engine_version = var.db_restore_snapshot_identifier == "" ? "17" : null
  instance_class = var.db_instance_class

  # Only when it is created (power coming back on): ignored afterwards
  snapshot_identifier = var.db_restore_snapshot_identifier == "" ? null : var.db_restore_snapshot_identifier

  db_name  = "townsquare"
  username = "townsquare"
  # write-only: never in the state or the plan. Sent when the instance is
  # created (a restore from a snapshot then sets it) or the version changes.
  password_wo         = ephemeral.random_password.db.result
  password_wo_version = local.db_password_version

  allocated_storage     = var.db_allocated_storage
  max_allocated_storage = var.db_max_allocated_storage
  storage_type          = "gp3"
  storage_encrypted     = true

  db_subnet_group_name   = aws_db_subnet_group.main.name
  vpc_security_group_ids = [aws_security_group.db.id]
  parameter_group_name   = aws_db_parameter_group.main.name
  publicly_accessible    = false
  multi_az               = false
  network_type           = "IPV4"

  # unused for now (the server logs in with the password), but free, and it
  # lets an operator connect with short-lived IAM tokens later
  iam_database_authentication_enabled = true

  backup_retention_period  = var.db_backup_retention_days
  backup_window            = "07:00-07:30" # UTC; overnight in North America
  maintenance_window       = "sun:07:30-sun:08:30"
  copy_tags_to_snapshot    = true
  delete_automated_backups = false

  # changes that need a restart (class, storage, parameters) wait for the
  # maintenance window instead of restarting the database mid-game; to
  # apply one at once, set this to true for that apply only (#174)
  apply_immediately = false

  auto_minor_version_upgrade      = true
  allow_major_version_upgrade     = false
  enabled_cloudwatch_logs_exports = ["postgresql"]

  # Deleting always snapshots first. Switching off names the snapshot (a
  # new one each time) and lifts the protection in an apply of its own:
  # deletion uses these values as they are in the state.
  deletion_protection       = var.deletion_protection && !local.releasing
  skip_final_snapshot       = false
  final_snapshot_identifier = local.releasing ? var.db_final_snapshot_identifier : "${local.name}-final"

  lifecycle {
    # the minor version moves with auto_minor_version_upgrade, and the
    # snapshot only matters when the instance is created: a later change of
    # either must never replace the database
    ignore_changes = [engine_version, snapshot_identifier]
  }

  depends_on = [aws_cloudwatch_log_group.db]
}

resource "aws_cloudwatch_log_group" "db" {
  name              = "/aws/rds/instance/${local.name}/postgresql"
  retention_in_days = var.log_retention_days
}

# --- Secrets the task reads -------------------------------------------------

# The whole connection string, so the server needs no change: RDS requires
# TLS, and the image trusts the RDS certificate authorities
# (NODE_EXTRA_CA_CERTS), so the certificate and hostname are verified.
resource "aws_secretsmanager_secret" "database_url" {
  name                    = "${local.name}/database-url"
  description             = "DATABASE_URL for the game server"
  recovery_window_in_days = 7
}

# Only while the database exists. Power off drops this version from the
# state, but it stays the secret's current value (Secrets Manager can't
# remove AWSCURRENT), which matches the snapshot. Power on creates the
# instance and this version again in one apply, with one new password.
#
# It comes after the database in the graph (it needs the address), so if
# setting the password fails, this isn't written: the old password and the
# old DATABASE_URL stay, and still agree.
resource "aws_secretsmanager_secret_version" "database_url" {
  count = local.db_enabled ? 1 : 0

  secret_id                = aws_secretsmanager_secret.database_url.id
  secret_string_wo         = "postgres://${aws_db_instance.main[0].username}:${ephemeral.random_password.db.result}@${aws_db_instance.main[0].address}:${aws_db_instance.main[0].port}/${aws_db_instance.main[0].db_name}?sslmode=verify-full"
  secret_string_wo_version = local.db_password_version
}

locals {
  # bump to issue a new METRICS_TOKEN (the deploy's roll picks it up)
  metrics_token_version = 1
}

ephemeral "random_password" "metrics_token" {
  length  = 48
  special = false
}

resource "aws_secretsmanager_secret" "metrics_token" {
  name                    = "${local.name}/metrics-token"
  description             = "METRICS_TOKEN: bearer token for the game server's /metrics"
  recovery_window_in_days = 7
}

resource "aws_secretsmanager_secret_version" "metrics_token" {
  secret_id                = aws_secretsmanager_secret.metrics_token.id
  secret_string_wo         = ephemeral.random_password.metrics_token.result
  secret_string_wo_version = local.metrics_token_version
}
