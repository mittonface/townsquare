# Hosting on AWS

Terraform for production hosting (ADR 0002 phase 8): the app, the accounts API
and live games, all on **`https://play.ottawaplaysbotc.com`**, in
**`ca-central-1`**. It works with Terraform 1.10+ or OpenTofu 1.10+.

```mermaid
flowchart LR
  B[Browser] -->|HTTPS + WSS<br/>play.ottawaplaysbotc.com| CF[CloudFront<br/>security headers]
  CF -->|default: OAC| S3[(S3: dist/)]
  CF -->|/api/*, /v2/*<br/>HTTPS + secret header<br/>play-origin.ottawaplaysbotc.com| ALB[ALB<br/>CloudFront prefix list only]
  subgraph VPC [VPC, 2 AZs, no NAT]
    subgraph Public subnets
      ALB -->|HTTPS :8001| T[Fargate task, ARM64<br/>public IP, no inbound but the ALB]
    end
    subgraph Private subnets
      DB[(RDS Postgres 17<br/>db.t4g.micro)]
    end
    T -->|TLS :5432| DB
  end
  T -->|443| AWS[ECR, Secrets Manager,<br/>CloudWatch Logs, SSM]
  GH[GitHub Actions<br/>main, OIDC] -.->|S3 sync, invalidate| CF
  GH -.->|push image, roll service| T
```

| File | What |
| --- | --- |
| [`bootstrap/`](bootstrap/main.tf) | The S3 bucket for Terraform state (S3 native locking). Applied once, with local state |
| [`network.tf`](network.tf) | VPC, public and private subnets in 2 AZs, security groups, the free S3 gateway endpoint |
| [`certificates.tf`](certificates.tf) | ACM certificates: the app's in us-east-1 (CloudFront), the origin's in ca-central-1 (ALB) |
| [`cdn.tf`](cdn.tf) | App bucket, CloudFront, security headers (CSP), the SPA fallback ([`spa-rewrite.js`](spa-rewrite.js)) |
| [`alb.tf`](alb.tf) | The ALB that only CloudFront can use |
| [`ecs.tf`](ecs.tf) | ECR, the ECS cluster, task definition and service, their IAM roles, logs |
| [`database.tf`](database.tf) | RDS and the Secrets Manager secrets (`DATABASE_URL`, `METRICS_TOKEN`) |
| [`github.tf`](github.tf) | GitHub OIDC provider and the deploy role |
| [`outputs.tf`](outputs.tf) | DNS records to add, GitHub variables, ECS Exec command |

The server image is [`server/Dockerfile`](../server/Dockerfile); deploys are
[`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml).

## First deploy

You need the AWS CLI signed in to the target account as an administrator,
Terraform (or `tofu`, in place of `terraform` below), the GitHub CLI, and access
to the DNS of `ottawaplaysbotc.com`. Run everything from `infra/`.

### 1. State bucket

```shell
cd infra
terraform -chdir=bootstrap init
terraform -chdir=bootstrap apply
terraform -chdir=bootstrap output -raw backend_hcl > backend.hcl
```

The bucket is `townsquare-tfstate-<account id>` (set `bucket_name` to choose
another). Keep `bootstrap/terraform.tfstate`; if you lose it, the bucket can be
re-imported with `terraform -chdir=bootstrap import aws_s3_bucket.state <name>`.
`backend.hcl` names nothing secret, so it may be committed.

### 2. Initialise the main stack

```shell
terraform init -backend-config=backend.hcl
```

Defaults are in [`variables.tf`](variables.tf). To change any, create
`terraform.tfvars`, e.g. `server_cpu = 512`. If the account already has a
GitHub OIDC provider (`token.actions.githubusercontent.com`), set
`create_github_oidc_provider = false`.

### 3. Certificates, then their DNS records

DNS is not in Route 53, so certificates are validated by records you add by
hand. Create just the two certificates first:

```shell
terraform apply -target=aws_acm_certificate.app -target=aws_acm_certificate.origin
terraform output acm_validation_records
```

Terraform warns that `-target` is for exceptional cases; this is one. Add
both CNAMEs at the DNS provider exactly as printed (`name` → `value`; some
providers want the name without the trailing `.ottawaplaysbotc.com.`). **Leave
them in place for good**: ACM renews the certificates through them.

### 4. Everything else

```shell
terraform apply
```

It waits (up to 2 hours) until ACM sees the validation records and issues both
certificates, usually a few minutes, then creates the rest: CloudFront takes
5 to 10 minutes and RDS about 10.

The ECS service starts with no image (`:initial` doesn't exist yet), so its
task fails to start until the first deploy in step 7. That is expected.

### 5. The site's DNS records

```shell
terraform output dns_records
```

Add both CNAMEs:

| Name | Value | Why |
| --- | --- | --- |
| `play.ottawaplaysbotc.com` | the CloudFront domain (`dxxxx.cloudfront.net`) | the site |
| `play-origin.ottawaplaysbotc.com` | the ALB's DNS name | how CloudFront reaches the server; its certificate names this host. Nobody else can use it: the ALB admits only CloudFront, with the secret header |

### 6. GitHub repository variables

```shell
terraform output -raw github_variables   # gh variable set ... lines
```

Run the printed `gh variable set` commands from the repository (or add the
values by hand under Settings > Secrets and variables > Actions > Variables):
`AWS_REGION`, `AWS_DEPLOY_ROLE_ARN`, `APP_BUCKET`,
`CLOUDFRONT_DISTRIBUTION_ID`, `ECR_REPOSITORY`, `ECS_CLUSTER`, `ECS_SERVICE`,
`ECS_TASK_FAMILY` and `ECS_CONTAINER`. They are variables, not secrets: none of
them grants anything without the OIDC trust.

In Settings > Pages, turn GitHub Pages off: the old Pages deploy is gone, and
the `CNAME` file at the root only mattered to it.

### 7. Deploy

The deploy role trusts only the **`main`** branch of `mittonface/townsquare`,
and the workflow runs on pushes to `main`. If `main` doesn't exist yet, create
it from `develop`:

```shell
git push origin origin/develop:refs/heads/main
```

Later merges to `main` deploy on their own. To redeploy without a change (e.g.
after a Terraform change to the task settings), run **Actions > Deploy > Run
workflow** on `main`.

The workflow builds the server image on an ARM64 runner, pushes
`townsquare-server:<commit sha>`, registers the newest task definition with that
image, rolls the service and waits until it's stable (failing if the
circuit breaker rolled it back). Then it builds the app, syncs `dist/` to the
bucket and invalidates CloudFront.

### 8. Check

- `https://play.ottawaplaysbotc.com` loads; register an account and start a
  live game.
- `curl -sI https://play.ottawaplaysbotc.com/api/me` answers `401` with the
  security headers.
- `curl -sI https://play-origin.ottawaplaysbotc.com/api/me` does **not**
  connect (the ALB admits only CloudFront).
- Logs: `aws logs tail /ecs/townsquare-production/server --follow --region ca-central-1`.

## How requests flow

**The app.** CloudFront's default behaviour serves the private bucket through
Origin Access Control. The bucket policy lets only this distribution read it.
`index.html` is uploaded with `Cache-Control: no-cache` and hashed bundles as
immutable, so a deploy takes effect at once while bundles stay cached. A
CloudFront Function sends paths without a file extension to `/index.html` (the
SPA fallback); it runs only on this behaviour, so the API's 401s and 404s are
not rewritten.

**`/api/*` and `/v2/*`** go to the ALB with caching disabled and the managed
`AllViewerExceptHostHeader` origin request policy: every cookie (the
`__Host-ts_session` session), every query string and every header, including
`Origin` (the server's CSRF and WebSocket origin check) and the WebSocket
handshake headers. CloudFront upgrades a request carrying `Upgrade: websocket`
to a WebSocket, end to end. `Host` isn't forwarded, because the ALB's
certificate is for `play-origin.ottawaplaysbotc.com`; the server doesn't use
it. The browser only ever sees one origin, so the cookie is first-party and
`SameSite=Strict` works, and there's no CORS.

**Timeouts.** The server pings every 30 s, well inside CloudFront's and the
ALB's idle timeouts (the ALB's is 3600 s).

**Client addresses.** CloudFront sets `X-Forwarded-For` to the viewer's address
(after anything the viewer sent) and the ALB appends CloudFront's, so the task
runs with `TRUST_PROXY=2`: the accounts API's per-IP limits use the second
entry from the end, which a client can't forge.

**ALB to task** is HTTPS too. The server only serves TLS outside development
(`server/config.js`), so the image's entrypoint makes a self-signed certificate
on each start; an ALB encrypts to HTTPS targets without verifying them.

**Database.** `DATABASE_URL` is a Secrets Manager secret with
`sslmode=verify-full`; the image trusts the RDS certificate authorities
(`NODE_EXTRA_CA_CERTS`). The server runs migrations on start.

**Deploys** start the new task, wait until `/healthz` passes, then drain the
old one for 30 s; ECS then sends it SIGTERM and the server closes every socket
with 1001, so clients reconnect to the new task, which loads the session from
Postgres. For those 30 s two tasks can hold the same session; the store's
version check stops a stale write from overwriting a newer one.

## Security

- **The ALB accepts only CloudFront.** Its security group allows 443 only from
  the `com.amazonaws.global.cloudfront.origin-facing` prefix list, and the
  listener forwards only requests carrying a secret `X-Origin-Verify` header
  (random, in Terraform state) for `/api/*` or `/v2/*`; everything else gets
  403. The prefix list alone would admit any distribution, including someone
  else's.
- **The task** accepts connections only from the ALB's security group. Its
  outbound traffic is HTTPS (AWS APIs) and Postgres to the database group.
  It runs as the non-root `node` user.
- **RDS** is in private subnets with no route to the internet, accepts only the
  task's security group, is encrypted, requires TLS (`rds.force_ssl`), keeps
  7 days of automated backups and has deletion protection. A final snapshot is
  taken on deletion.
- **Secrets** (`DATABASE_URL`, `METRICS_TOKEN`) are in Secrets Manager and only
  the task execution role can read them. The database password, metrics token
  and origin header secret are also in the Terraform state, which is why the
  state bucket is private, encrypted and TLS-only.
- **Deploys use OIDC.** The role trusts only
  `repo:mittonface/townsquare:ref:refs/heads/main`, not pull requests, other
  branches or tags, and may only sync the app bucket, invalidate this
  distribution, push to this ECR repository, register task definitions, update
  this service and pass its two roles to ECS.
- **Headers** (CloudFront response headers policy, on every response): HSTS for
  two years, `X-Content-Type-Options`, `X-Frame-Options: DENY`,
  `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`,
  `Cross-Origin-Opener-Policy` and this CSP:
  - `script-src 'self' 'sha256-…' https://www.googletagmanager.com`: the bundle,
    the inline Google Analytics snippet in `index.html` (by hash, computed from
    the file at apply time) and gtag.js. **If that snippet changes, run
    `terraform apply`**, or Analytics stops loading.
  - `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`: Font Awesome
    and Vue set inline styles; Google Fonts' stylesheet.
  - `font-src 'self' https://fonts.gstatic.com`.
  - `img-src 'self' data: blob: https:` and `connect-src 'self'
    wss://play.ottawaplaysbotc.com https:`, because custom scripts can be loaded
    from any HTTPS URL and name character art on any host. This also covers
    Google Analytics' beacons.
  - `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`,
    `frame-ancestors 'none'`.
- ECR scans images on push; tags are immutable.

Not set up yet, to keep costs down (add when needed): AWS WAF on CloudFront
(about USD 6+/month; the accounts API already rate-limits logins and
registrations per IP and per email), CloudFront access logs, VPC flow logs,
customer managed KMS keys, Container Insights. `trivy config infra` passes
with these recorded as inline `trivy:ignore` comments.

## Why no NAT gateway

The task needs outbound HTTPS to pull its image from ECR, read its secrets,
write logs and (for ECS Exec) talk to SSM. The usual setup puts it in a private
subnet behind a NAT gateway: about **USD 37/month** in ca-central-1 per AZ,
plus USD 0.05/GB. Interface VPC endpoints for those services (ecr.api,
ecr.dkr, secretsmanager, logs, ssmmessages) avoid the NAT but cost about
**USD 8/month each per AZ**, more than the NAT.

Instead the task runs in a **public subnet with a public IP** (USD 3.65/month)
and a security group that admits nothing but the ALB, so nothing on the
internet can connect to it; a public address without an inbound rule is no
more reachable than a private one. Image layers come through the free S3
gateway endpoint. The database stays in private subnets with no internet route
at all. The trade-off: the task's outbound traffic isn't confined to AWS
endpoints (its security group allows 443 to anywhere), which a private
subnet with VPC endpoints and endpoint policies would give.

## Operations

### Resetting a password (`node server/admin.js`) through ECS Exec

The service has ECS Exec enabled, and the container already has
`DATABASE_URL`. Install the
[Session Manager plugin](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-install-plugin.html),
then:

```shell
terraform output -raw ecs_exec_example
# or by hand:
TASK=$(aws ecs list-tasks --region ca-central-1 --cluster townsquare-production \
  --service-name server --query 'taskArns[0]' --output text)
aws ecs execute-command --region ca-central-1 --cluster townsquare-production \
  --task "$TASK" --container server --interactive \
  --command "node admin.js reset-password someone@example.com"
```

It prompts twice for the new password (the session is interactive). The working
directory is `/app/server`. The same works for `--command "sh"` to look around.

### Changing task settings

Edit `ecs.tf` (environment, CPU, memory) and `terraform apply`. That registers
a new task definition revision but doesn't roll the service; the next deploy
uses it. To apply it at once, run the Deploy workflow by hand.

### Database access

Postgres is only reachable from the task's security group. For a `psql`
session, run a one-off task (or ECS Exec into the server and use `node` with
`pg`). Restore from backups with RDS point-in-time restore to a new instance,
then point the `database-url` secret at it.

### Voice later (ADR 0001)

LiveKit fits beside the game server without changes here: another ECS service
in the same cluster and the public subnets (output `network`), with a public
IP and its own security group allowing UDP 7882 and TCP 7881 from anywhere,
signalling (TCP 7880) behind the ALB or its own hostname, and a TURN hostname
and certificate. The `Permissions-Policy` header will need
`microphone=(self)`, and the CSP `connect-src` the LiveKit and TURN URLs.

## Cost (rough, USD/month, ca-central-1, light traffic)

| Item | Cost |
| --- | --- |
| ALB (hourly + a little LCU) | ~20 |
| RDS db.t4g.micro, single AZ, 20 GiB gp3 (backups within the free allocation) | ~16 |
| Fargate ARM64, 0.25 vCPU / 1 GiB, one task | ~9 |
| Public IPv4: the task, and the ALB's two | ~11 |
| Secrets Manager (2 secrets) | ~1 |
| CloudFront, S3, ECR (20 images), CloudWatch Logs | ~1–3 |
| **Total** | **~USD 60** |

CloudFront's free tier (1 TB and 10 million requests a month) covers this app.
The largest items are fixed: the ALB and RDS.

## Teardown

```shell
# allow deletion of the database and load balancer
terraform apply -var deletion_protection=false
# RDS takes a final snapshot (townsquare-production-final); the app bucket and
# ECR images go with the stack (both are rebuilt from git)
terraform destroy
```

Then remove the DNS records, and the GitHub variables. The final snapshot and
the state bucket remain (the bootstrap's bucket has `prevent_destroy`); delete
them by hand if you no longer want them. Secrets are deleted after a 7-day
recovery window.
