# Power modes (#103) gave these resources a count: the existing objects are
# instance [0]. Stated rather than left to Terraform's implicit move, so the
# database in particular can never be planned for replacement.

moved {
  from = aws_lb.main
  to   = aws_lb.main[0]
}

moved {
  from = aws_lb_target_group.server
  to   = aws_lb_target_group.server[0]
}

moved {
  from = aws_lb_listener.https
  to   = aws_lb_listener.https[0]
}

moved {
  from = aws_lb_listener_rule.from_cloudfront
  to   = aws_lb_listener_rule.from_cloudfront[0]
}

moved {
  from = aws_ecs_service.server
  to   = aws_ecs_service.server[0]
}

moved {
  from = aws_db_instance.main
  to   = aws_db_instance.main[0]
}

moved {
  from = aws_secretsmanager_secret_version.database_url
  to   = aws_secretsmanager_secret_version.database_url[0]
}
