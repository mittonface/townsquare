# Hosting on AWS

Production hosting (ADR 0002 phase 8): the app, the accounts API and live
games, all on one domain (**`play.ottawaplaysbotc.com`** here), in
**`ca-central-1`** (account `009960124252` here).

**This is how we run it, written in the first person for our account; it is
"here is ours, adapt at your own risk", not a supported product.** The
supported way to host your own copy is the Docker Compose stack: see
[`docs/self-hosting.md`](../docs/self-hosting.md). If you do want your own
AWS copy, start with the checklist below, then read the rest with your own
values in place of ours.

## Deploying your own copy (fork checklist)

Cost first: roughly USD 60 a month for the site plus about USD 60 for LiveKit
while power is `on` (see [Cost](#cost-rough-usdmonth-ca-central-1-light-traffic));
[power modes](#power-modes) cut it between game nights, to about USD 5 when
`idle`. You need an AWS account you administer, admin rights on your GitHub
fork, and a domain whose DNS you control (Cloudflare can be automated).

This stack is ours, shared as-is: adapt it at your own risk (the supported
self-hosting path is Docker Compose, [`docs/self-hosting.md`](../docs/self-hosting.md)).
Nothing in Terraform or the workflows defaults to our instance: a value you
leave out fails the plan, or the workflow skips with a notice or fails,
rather than pointing at our site.

1. **Terraform variables.** Copy [`fork.tfvars.example`](fork.tfvars.example)
   over [`terraform.tfvars`](terraform.tfvars) (ours, which Terraform loads
   on its own in every workflow) and set every value. Required, with no
   defaults in [`variables.tf`](variables.tf): `region`, `domain_name`,
   `origin_domain_name`, `github_repository` and `github_oidc_subject_prefix`
   (below); with `livekit_enabled = true`, also `livekit_domain_name` and
   `turn_domain_name`. Also `site_enabled` (starts the certificate phases,
   [step 5](#5-phase-1-the-certificates-then-their-dns-records)). Optional:
   `github_deploy_branch` (`main`) and the sizing defaults (`server_cpu`,
   `db_instance_class`, `livekit_instance_type`, ...).
2. **Bootstrap stack** ([`bootstrap/bootstrap.cfn.yml`](bootstrap/bootstrap.cfn.yml),
   created once in the AWS console, in the same region as everything else):
   parameters Repository (`owner/name` of your fork) and OIDC subject prefix
   (both required, no defaults), GitHub environment (`production`), and
   whether to create the GitHub OIDC provider (`false` if your account
   already has one).
3. **OIDC subject prefix.** The roles trust GitHub's immutable subject,
   `repo:<owner>@<owner_id>/<repo>@<repo_id>`. Get it, with your numeric
   owner and repository ids, from
   `gh api repos/OWNER/REPO/actions/oidc/customization/sub` (the
   `sub_claim_prefix` field). Use it for both the stack's
   `GitHubSubjectPrefix` parameter and `github_oidc_subject_prefix`.
4. **Repository variables** (Settings → Secrets and variables → Actions →
   Variables), from the stack's outputs: `AWS_REGION`, `TF_STATE_BUCKET`,
   `TF_PLAN_ROLE_ARN`, `TF_APPLY_ROLE_ARN` ([step 2](#2-set-the-repository-variables-github)).
   Without all four (`AWS_REGION` included: there is no default region),
   Deploy, Power and the plan skip with a notice. **`SITE_URL`** is
   optional: Deploy and Power use `https://<domain_name>` from the plan
   ([`site-url.sh`](../.github/scripts/site-url.sh)); the manual Smoke test
   workflow needs it (or `SMOKE_BASE_URL`, or an address typed in) and fails
   without one. No workflow falls back to our site.
5. **Optional variables and secrets:** `CLOUDFLARE_ZONE_ID` variable and
   `CLOUDFLARE_API_TOKEN` (environment secret) and
   `CLOUDFLARE_API_TOKEN_READ` for DNS automation
   ([Cloudflare DNS](#cloudflare-dns-optional)); `SANDBOX_ACCOUNTS` secret
   ([the bot sandbox's allow-list](#the-bot-sandboxs-allow-list));
   `SMOKE_ENABLED` and `SMOKE_BASE_URL` variables and `SMOKE_EMAIL` /
   `SMOKE_PASSWORD` secrets ([step 8](#8-check-and-turn-on-the-smoke-tests)).
6. **The `production` environment**, restricted to `main`
   ([step 3](#3-create-the-production-environment-github)), and a `main`
   branch with the release flow ([step 4](#4-create-main-and-the-release-flow)).
7. **DNS:** records for your domain, the origin domain and (voice) the
   LiveKit and TURN domains, from the deploy run's summary, or automated
   with Cloudflare. The certificates are validated through DNS.
8. **`.github/production.env`:** `DB_INSTANCE` is
   `townsquare-<environment>`; change it if you change `environment`.
9. **Prose:** the instance values in the rest of this file (the domain,
   region and account id) are ours; read them as yours.

Not needed on AWS: the Docker Compose files in `deploy/` and the GHCR image
(`ghcr.io/mittonface/townsquare`). Production builds its own ARM64 server
image ([`server/Dockerfile`](../server/Dockerfile)) into your ECR and serves
the app from CloudFront and S3.

To keep your fork current, add this repository as `upstream` and merge it;
the files you will have changed are the ones above, and
[`docs/self-hosting.md`](../docs/self-hosting.md#keeping-a-fork-in-sync) has
the rest. Operating it day to day (admin tool, backups, troubleshooting) is
in [`docs/operations.md`](../docs/operations.md); AWS-specific parts are
below ([ECS Exec](#running-serveradminjs-resetting-a-password-through-ecs-exec),
[rolling back](#rolling-back), [LiveKit](#voice-livekit)).

**Nobody runs Terraform locally.** Infrastructure changes go through pull
requests into `main`, and GitHub Actions applies them:

| When | Workflow | What happens |
| --- | --- | --- |
| A pull request into `main` (normally `develop` → `main`) | [`infra-plan.yml`](../.github/workflows/infra-plan.yml) | `terraform fmt -check`, `init`, `validate`, `test` and `plan`, as the read-only **`townsquare-tf-plan`** role. One sticky PR comment: what will be added, changed and destroyed (destroys and replacements highlighted), the DNS records once known, and the full plan. |
| A merge into `main` (or **Actions → Deploy → Run workflow** on `main`) | [`deploy.yml`](../.github/workflows/deploy.yml) | `terraform plan` + `apply` as **`townsquare-tf-apply`** in the `production` environment, then the server image and ECS service, then the app to S3 and CloudFront, then (optionally) the smoke tests. DNS records to add are in the run's summary. |

```mermaid
flowchart LR
  B[Browser] -->|HTTPS + WSS<br/>play.ottawaplaysbotc.com| CF[CloudFront<br/>security headers]
  CF -->|default: OAC| S3[(S3: dist/)]
  CF -->|/avatars/*: OAC| AV[(S3: avatars)]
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
  T -->|443, S3 endpoint| AV
  GH[GitHub Actions<br/>main, OIDC] -.->|terraform apply| VPC
  GH -.->|S3 sync, invalidate| CF
  GH -.->|push image, roll service| T
```

| File | What |
| --- | --- |
| [`bootstrap/bootstrap.cfn.yml`](bootstrap/bootstrap.cfn.yml) | CloudFormation, created once by hand: the Terraform state bucket, the GitHub OIDC provider, the plan and apply roles, the permissions boundary |
| [`terraform.tfvars`](terraform.tfvars) | Committed settings for this instance: region, hostnames, repository and OIDC subject (no defaults in `variables.tf`), `site_enabled` (the certificate phases), `livekit_enabled` |
| [`fork.tfvars.example`](fork.tfvars.example) | A fork's starting point: copy it over `terraform.tfvars` and set your own values (adapt at your own risk) |
| [`main.tf`](main.tf) | The `site` module, created only when `site_enabled = true` |
| [`certificates.tf`](certificates.tf) | ACM certificates: the app's in us-east-1 (CloudFront), the origin's in ca-central-1 (ALB) |
| [`dns.tf`](dns.tf) | Optional: every DNS record in Cloudflare |
| [`outputs.tf`](outputs.tf) | DNS records, and what the deploy jobs deploy to |
| [`site/network.tf`](site/network.tf) | VPC, public and private subnets in 2 AZs, security groups, the free S3 gateway endpoint |
| [`site/cdn.tf`](site/cdn.tf) | App bucket, CloudFront, security headers (CSP), the SPA fallback ([`spa-rewrite.js`](site/spa-rewrite.js)) |
| [`site/avatars.tf`](site/avatars.tf) | The bucket for custom avatars players upload (served at `/avatars/*`) |
| [`site/alb.tf`](site/alb.tf) | The ALB that only CloudFront can use |
| [`site/ecs.tf`](site/ecs.tf) | ECR, the ECS cluster, task definition and service, their IAM roles, logs |
| [`site/database.tf`](site/database.tf) | RDS and the Secrets Manager secrets (`DATABASE_URL`, `METRICS_TOKEN`) |
| [`site/deploy-role.tf`](site/deploy-role.tf) | The narrow role the app and server deploy jobs use |
| [`tests/`](tests/phases.tftest.hcl) | `terraform test` with mocked providers: what each phase creates |

The server image is [`server/Dockerfile`](../server/Dockerfile).

## First deploy

You need: the AWS console as an administrator of account `009960124252`,
admin rights on the GitHub repository, and access to the DNS of
`ottawaplaysbotc.com`. No local tools.

### 1. Create the bootstrap stack (AWS console)

1. Download [`infra/bootstrap/bootstrap.cfn.yml`](bootstrap/bootstrap.cfn.yml)
   from GitHub (open it, then **Download raw file**).
2. Sign in to the AWS console and switch the region (top right) to
   **Canada (Central) ca-central-1**. The stack must be in the same region as
   everything else.
3. Open **CloudFormation → Stacks → Create stack → With new resources
   (standard)**.
4. **Prepare template:** *Choose an existing template*. **Template source:**
   *Upload a template file* → **Choose file** → `bootstrap.cfn.yml` → **Next**.
5. **Stack name:** `townsquare-bootstrap`. Parameters:

   | Parameter | Value |
   | --- | --- |
   | Repository (owner/name) | `mittonface/townsquare` (the default) |
   | OIDC subject prefix (sub_claim_prefix) | `repo:mittonface@5082908/townsquare@1499348838` (the default) |
   | GitHub environment that may apply | `production` (the default) |
   | Create the GitHub OIDC provider? | `true`, unless **IAM → Identity providers** already lists `token.actions.githubusercontent.com`; then `false` |
   | State bucket name (optional) | leave empty (`townsquare-tfstate-009960124252`) |

   **Next**.
6. **Configure stack options:** leave the defaults (optionally turn on
   **Termination protection** on this page). **Next**.
7. **Review:** tick **I acknowledge that AWS CloudFormation might create IAM
   resources with custom names**, then **Submit**.
8. Wait for `CREATE_COMPLETE` (about a minute), then open the **Outputs** tab.
   It has `StateBucket`, `PlanRoleArn`, `ApplyRoleArn` and `Region`.

### 2. Set the repository variables (GitHub)

**Settings → Secrets and variables → Actions → Variables tab → New
repository variable**, once per row:

| Name | Value |
| --- | --- |
| `AWS_REGION` | `ca-central-1` (output `Region`) |
| `TF_STATE_BUCKET` | output `StateBucket`, e.g. `townsquare-tfstate-009960124252` |
| `TF_PLAN_ROLE_ARN` | output `PlanRoleArn` (`arn:aws:iam::009960124252:role/townsquare-tf-plan`) |
| `TF_APPLY_ROLE_ARN` | output `ApplyRoleArn` (`arn:aws:iam::009960124252:role/townsquare-tf-apply`) |

They are variables, not secrets: none grants anything without the OIDC
trust. Until they are set, both workflows skip with a notice. Everything else
the deploy needs (bucket, distribution, ECR repository, ECS names, deploy
role) comes from Terraform's outputs on every run; nothing else is copied by
hand. (Variables from an older setup, such as `AWS_DEPLOY_ROLE_ARN`,
`APP_BUCKET`, `ECS_*`, are no longer read; delete them if they exist.)

Optional, later: `CLOUDFLARE_ZONE_ID` ([Cloudflare DNS](#cloudflare-dns-optional)),
`SMOKE_ENABLED` = `true` (step 8) and `SMOKE_BASE_URL`.

### 3. Create the `production` environment (GitHub)

**Settings → Environments → New environment**, name **`production`** →
**Configure environment**:

- **Deployment branches and tags:** *Selected branches and tags* → **Add
  deployment branch or tag rule** → `main` → **Add rule**.
- **Required reviewers** (optional): if you tick it, every apply waits for
  your approval in the Actions tab. Only the `infra` job uses the environment,
  so it's one approval per deploy.
- Leave **Environment secrets** empty unless you use Cloudflare (then add
  `CLOUDFLARE_API_TOKEN`, see below).

The apply role trusts only the OIDC subject
`repo:mittonface@5082908/townsquare@1499348838:environment:production`, so
only jobs in this environment, which only `main` may use, can apply.

This repository uses GitHub's **immutable OIDC subject**, which carries the
owner and repository ids instead of only their names, so a renamed or
transferred repository (or a new one that takes the old name) can't assume the
roles. The legacy `repo:owner/name:...` form is not trusted. For a fork, find
your prefix with `gh api repos/OWNER/REPO/actions/oidc/customization/sub` (the
`sub_claim_prefix` field) and pass it as the `GitHubSubjectPrefix` stack
parameter and the `github_oidc_subject_prefix` Terraform variable.

### 4. Create `main`, and the release flow

`develop` stays the working branch; **`main` is what's deployed**.

1. **Code → branches** (or the branch dropdown) → **New branch**: name
   `main`, source **`develop`** → **Create branch**. The push starts **Deploy**
   (phase 1, below).
2. Protect it: **Settings → Branches → Add branch ruleset** (or *Add classic
   branch protection rule*) for `main`: require a pull request, and the status
   checks **Terraform plan** and the **Tests** jobs.
3. From then on, to release: **Pull requests → New pull request**, base
   `main` ← compare `develop`. The PR gets the test summary and the **plan
   comment**. Read the plan (anything destroyed or replaced is called out at
   the top), then merge: that deploys.

A release PR needs a `CHANGELOG.md` entry or the `no changelog` label
(changelog check), like any PR.

### 5. Phase 1: the certificates, then their DNS records

[`terraform.tfvars`](terraform.tfvars) starts with `site_enabled = false`. So
the first deploy (from creating `main`) creates **only the two ACM
certificates**: `play.ottawaplaysbotc.com` (us-east-1, for CloudFront) and
`play-origin.ottawaplaysbotc.com` (ca-central-1, for the ALB). The app and
server jobs are skipped.

1. Open **Actions → Deploy →** that run. Its summary starts with **"👉 Action
   needed: add these DNS records"**: two CNAMEs.
2. At the DNS provider, add both exactly as shown (`Name` → `Value`; some
   providers want the name without the trailing `.ottawaplaysbotc.com.`).
   **DNS only** if the provider offers proxying (Cloudflare: grey cloud).
   **Leave them in place for good**: ACM renews the certificates through them.
3. Wait a few minutes. The next plan comment shows each certificate's status;
   you want `ISSUED` (**AWS console → Certificate Manager**, in us-east-1 and in
   ca-central-1, shows it too).

### 6. Phase 2: the site, then its DNS records

1. On a branch from `develop`, change `infra/terraform.tfvars` to
   `site_enabled = true`, PR it into `develop`, merge, then open the release
   PR `develop` → `main`.
2. The plan comment lists everything to be created (about 70 resources: VPC,
   ALB, CloudFront, ECS, RDS, …; about 95 with voice, `livekit_enabled`,
   and Cloudflare DNS) and warns if a certificate isn't issued yet:
   if so, wait (the apply gives up after 45 minutes).
3. Merge. The deploy takes 20 to 30 minutes (CloudFront and RDS are slow),
   then builds and deploys the server and the app.
4. Its summary lists **"👉 Add the site's DNS records"**. Add both CNAMEs,
   DNS only:

   | Name | Value | Why |
   | --- | --- | --- |
   | `play.ottawaplaysbotc.com` | the CloudFront domain (`dxxxx.cloudfront.net`) | the site |
   | `play-origin.ottawaplaysbotc.com` | the ALB's DNS name | how CloudFront reaches the server (its certificate names this host). Nobody else can use it: the ALB admits only CloudFront, with the secret header |

   Until `play-origin` resolves, `/api` and `/v2` answer 502.

### 7. Turn off GitHub Pages

**Settings → Pages → Build and deployment → Source: None** (or *Unpublish
site*). The site now lives on AWS.

### 8. Check, and turn on the smoke tests

- `https://play.ottawaplaysbotc.com` loads; register an account and start a
  live game.
- `curl -sI https://play.ottawaplaysbotc.com/api/me` answers `401` with the
  security headers.
- `curl -sI https://play-origin.ottawaplaysbotc.com/api/me` does **not**
  connect (the ALB admits only CloudFront).
- Logs: **CloudWatch → Log groups → `/ecs/townsquare-production/server`**.

Then set the repository variable **`SMOKE_ENABLED`** = `true`: every deploy
then runs the smoke suite (`tests/smoke`) against the live site (or
`SMOKE_BASE_URL`). It registers and deletes two throwaway accounts per run.
**Actions → Smoke test → Run workflow** still runs it by hand.

With `SMOKE_ENABLED` on, a deploy also runs the **Voice smoke test** job when
power is `on` and LiveKit is running (it is skipped otherwise). It logs in to
the game server as a dedicated smoke-test account, hosts a throwaway live game,
asks for a voice token as the app does, and connects to LiveKit's signalling
(`wss://livekit.ottawaplaysbotc.com`) with it, waiting for LiveKit's join
answer ([`voice-smoke.mjs`](../.github/scripts/voice-smoke.mjs)). If any step
fails, the job fails and the run's summary says which. To set it up:

1. Register an account for it in the app (any email you control, a long random
   password, display name "Smoke test"). It is never deleted: each run leaves
   one tiny stored game behind.
2. Add two **repository secrets** (Settings → Secrets and variables →
   Actions): **`SMOKE_EMAIL`** and **`SMOKE_PASSWORD`** for that account.
   Without them the job only warns ("skipped") and the deploy stays green.

Run it locally with `SMOKE_BASE_URL=... SMOKE_EMAIL=... SMOKE_PASSWORD=...
node .github/scripts/voice-smoke.mjs`.

## Cloudflare DNS (optional)

If `ottawaplaysbotc.com` is on Cloudflare, Terraform can manage every record
(the two ACM validation CNAMEs and the `play` / `play-origin` CNAMEs). Then the
two-phase dance is unnecessary: set `site_enabled = true` before the first
release and **one apply** creates the certificates, their validation records,
waits for them to be issued, builds the site and points DNS at it.

All records are **DNS only** (`proxied = false`, the grey cloud), TTL Auto. Do
not proxy them: a proxied validation record answers with Cloudflare's
addresses, so ACM validation (and every renewal) fails; and a proxied `play`
would put a second CDN in front of CloudFront, with its own TLS and caching,
hiding the browser from CloudFront's headers and the server's origin checks.
`play-origin` must reach the ALB directly, which admits only CloudFront.

1. **The zone ID.** Cloudflare dashboard → the `ottawaplaysbotc.com` zone →
   **Overview**. In the right-hand column, under **API**, copy **Zone ID**.
2. **The apply token** (edit). **My Profile** (top right) → **API Tokens →
   Create Token →** *Edit zone DNS* → **Use template** (or *Custom token*):
   - **Permissions:** `Zone` · `DNS` · `Edit` (only this one).
   - **Zone Resources:** `Include` · `Specific zone` · `ottawaplaysbotc.com`.
   - Optionally a **TTL** (expiry) you'll remember to renew.
   - **Continue to summary → Create Token**, and copy it (it is shown once).
3. **The plan token** (read-only, recommended). **Create Token → Create Custom
   Token**: name `townsquare-plan`, **Permissions** `Zone` · `DNS` · `Read`,
   **Zone Resources** `Include` · `Specific zone` · `ottawaplaysbotc.com`.
4. **In GitHub:**
   - **Settings → Environments → production → Environment secrets → Add
     environment secret:** `CLOUDFLARE_API_TOKEN` = the edit token. As an
     environment secret, only the deploy's `infra` job (on `main`) can read
     it; a pull request can't.
   - **Settings → Secrets and variables → Actions → Secrets tab → New
     repository secret:** `CLOUDFLARE_API_TOKEN_READ` = the read token. Plans
     on pull requests use it. Any same-repository PR can read it, which is
     why it's read-only.
   - **Variables tab → New repository variable:** `CLOUDFLARE_ZONE_ID` = the
     zone ID.
5. Set `site_enabled = true` in `terraform.tfvars` and release (step 4).

If `play`, `play-origin` or the `_….play…` validation names already exist in
Cloudflare, delete them first: Terraform creates records, and Cloudflare
refuses a CNAME next to another record of the same name.

**Careful:** removing `CLOUDFLARE_ZONE_ID` (or the token) makes the next
deploy delete the records Terraform made, which takes the site off the air
until you add them by hand. The site itself stays: only `site_enabled`
creates or destroys it.

The plan role needs nothing extra for Cloudflare: Terraform reads the records
with the token, not through AWS.

## How deploys work

`deploy.yml`, on a push to `main`:

1. **`infra`** (environment `production`, role `townsquare-tf-apply`):
   read the stored [power mode](#power-modes) (default `on`), then
   `terraform init` (backend from `TF_STATE_BUCKET`), `plan -out=tfplan`,
   `apply tfplan` (exactly what was planned). Its outputs (`deploy`,
   `site_enabled`, the power mode) become the job's outputs; the DNS records
   go to the job summary. If it fails, nothing else runs.
2. **`server`** (if `site_enabled`, role `townsquare-production-github-deploy`):
   build the image on a native ARM64 runner and push
   `townsquare-server:<commit sha>`. When power is `on`,
   [`ecs-roll.sh`](../.github/scripts/ecs-roll.sh) takes the newest task
   definition revision (it carries Terraform's settings), swaps in the image,
   registers it, points the service at it and waits up to 25 minutes for
   *that* deployment to complete, failing if the circuit breaker rolled it
   back. When power is `idle` or `off` the image just waits in ECR.
3. **`app-build`** (in parallel, no AWS credentials): `npm ci`, `npm run
   build`, the CSP test.
4. **`app`** (after `infra` and `app-build`, in every power mode; it doesn't
   wait for the server rollout): sync `dist/` to the bucket (hashed bundles
   immutable and never deleted, `index.html` last with `no-cache`) and
   invalidate CloudFront.
5. **`smoke`** (if `SMOKE_ENABLED` is `true` and power is `on`, after the
   server and the app), and **`voice-smoke`** (the same, and LiveKit running,
   after the server and the LiveKit job: [step 8](#8-check-and-turn-on-the-smoke-tests)).

One deploy (or [Power](#power-modes) switch) runs at a time, and a running
one is never cancelled (concurrency group `deploy-production`).

## Security model

| Who | Assumes | Trusted for (OIDC `sub`) | Can |
| --- | --- | --- | --- |
| Pull request plan job | `townsquare-tf-plan` | `repo:mittonface@5082908/townsquare@1499348838:pull_request` | `ReadOnlyAccess`, minus secret values, S3 objects other than the state and the power mode, old object versions, and log contents; writes nothing (plans run with `-lock=false`) |
| Deploy `infra` job | `townsquare-tf-apply` | `repo:mittonface@5082908/townsquare@1499348838:environment:production` | `AdministratorAccess` within the `townsquare-workload-boundary` |
| Deploy `server` / `app` jobs | `townsquare-production-github-deploy` | `repo:mittonface@5082908/townsquare@1499348838:ref:refs/heads/main` | sync the app bucket, invalidate the distribution, push to the ECR repository, register task definitions, update the service, pass its two roles to ECS |

- **The plan role is reachable by any same-repository PR.** A PR can change
  `infra-plan.yml` itself, so anyone who can push a branch to this repository
  can run code with the plan role. It can read the account's configuration
  and the Terraform state, but **no secret value**: the database password,
  `METRICS_TOKEN` and the LiveKit API secret are never in the state
  ([Secrets](#secrets)), and the role is denied `GetSecretValue`. It is also
  denied reading S3 objects other than the state and the power mode (so not
  players' avatars, the app bucket or old state versions) and the contents
  of CloudWatch and RDS logs. It writes nothing: PR plans run with
  `-lock=false`, so a PR can neither delete a deploy's lock (two applies at
  once could corrupt the state) nor leave one behind to block deploys. The
  one secret it can still read is the **origin-verify header** (in the state,
  and in the CloudFront and ALB configuration any read-only role sees),
  which would let someone reach the ALB without CloudFront's headers. **Only
  give write access to people you'd trust with that.** Fork PRs get no OIDC
  token and are skipped.
- **The apply role** is administrator because the stack makes VPCs, IAM roles,
  RDS, CloudFront and more, and a hand-kept list of every action breaks with
  each new resource. Its permissions boundary keeps it from undoing the
  bootstrap: it can't change the plan or apply roles, the OIDC provider, the
  boundary policy, the state bucket's settings or old versions, or the
  bootstrap stack; it can create IAM roles only with the same boundary (so it
  can't mint an unbounded admin role to get around that), can't remove a
  boundary, and can't create IAM users or access keys. Only `main`, through
  the `production` environment, gets it; add required reviewers to gate every
  apply.
- **The deploy jobs** install and build third-party code (npm, Docker), so
  they get the narrow deploy role, never the apply role; `app-build` gets no
  AWS credentials at all.
- **Cloudflare:** the edit token is a `production` environment secret (only
  the `infra` job); plans use a read-only token.
- **Plan output is public** on a public repository: resource names, IDs and
  the account ID appear in the comment. Sensitive values are redacted by
  Terraform; the plan file itself (which holds them) never leaves the runner.

### The site

- **The ALB accepts only CloudFront.** Its security group allows 443 only from
  the `com.amazonaws.global.cloudfront.origin-facing` prefix list, and the
  listener forwards only requests carrying a secret `X-Origin-Verify` header
  (random, in Terraform state) for `/api/*` or `/v2/*`; everything else gets
  403. The prefix list alone would admit any distribution, including someone
  else's.
- **The task** accepts connections only from the ALB's security group. Its
  outbound traffic is HTTPS (AWS APIs) and Postgres to the database group.
  It runs as the non-root `node` user. Its IAM role allows ECS Exec and
  writing, reading and deleting `avatars/*` in the avatars bucket, nothing
  else.
- **Avatars** are in a private bucket like the app's (public access blocked,
  ACLs off, encrypted, TLS only); only this distribution can read it, and
  only `avatars/*`. See [Avatars](#avatars).
- **RDS** is in private subnets with no route to the internet, accepts only the
  task's security group, is encrypted, requires TLS (`rds.force_ssl`), keeps
  7 days of automated backups and has deletion protection. A final snapshot is
  taken on deletion.
- **Secrets** (`DATABASE_URL`, `METRICS_TOKEN`, and with voice the LiveKit
  key and secret) are in Secrets Manager; the task execution role reads them.
  See [Secrets](#secrets).
- **Headers** (CloudFront response headers policy, on every response): HSTS for
  two years, `X-Content-Type-Options`, `X-Frame-Options: DENY`,
  `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`,
  `Cross-Origin-Opener-Policy` and this CSP:
  - `script-src 'self'` (plus `'sha256-…'` for each inline script in
    `index.html`, computed from the file at apply time; there are none today):
    the bundle only. **If an inline script is added or changes, the next
    deploy re-applies the hash**; the plan comment shows the CSP change.
    `'wasm-unsafe-eval'` lets the page compile WebAssembly, and nothing else
    (no `eval()` or `new Function()`): the enhanced noise suppression
    (#304) runs RNNoise as WebAssembly in an AudioWorklet. The worklet module
    and the `.wasm` are files in `assets/` on this origin (no `blob:` or
    `data:` URLs), loaded only when someone turns it on. Without it the
    toggle says it couldn't start, and the browser's noise suppression stays
    on.
  - `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`: Font Awesome
    and Vue set inline styles; Google Fonts' stylesheet.
  - `font-src 'self' https://fonts.gstatic.com`.
  - `img-src 'self' data: blob: https:` and `connect-src 'self'
    wss://play.ottawaplaysbotc.com https:`, because custom scripts can be loaded
    from any HTTPS URL and name character art on any host.
  - `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`,
    `frame-ancestors 'none'`.
- ECR scans images on push; tags are immutable.

Not set up yet, to keep costs down (add when needed): AWS WAF on CloudFront
(about USD 6+/month; the accounts API already rate-limits logins and
registrations per IP and per email), CloudFront access logs, VPC flow logs,
customer managed KMS keys, Container Insights. CI runs
`trivy config` (infra/ and server/Dockerfile) and `tflint` on every pull
request (`.github/workflows/infra-lint.yml`); what trivy flags and we accept
is an inline `trivy:ignore` comment with its reason, or an entry in
`.trivyignore.yaml`.

### Secrets

The database password, `METRICS_TOKEN` and the LiveKit API secret are
**never in the Terraform state or a plan** (#170). Terraform generates each
as an *ephemeral* `random_password` (a new value on every run, stored
nowhere) and hands it over through *write-only* arguments (`password_wo` on
the database, `secret_string_wo` on the secret versions), which the provider
sends only when the resource is created or its `*_wo_version` changes, and
never stores. So each value is written once and then left alone; a plan
shows only the version number. The game server and LiveKit read the
secrets from Secrets Manager when a task starts.

| Secret | Holds | Written when | New value |
| --- | --- | --- | --- |
| `townsquare-production/database-url` | `DATABASE_URL`, with the database password | the database is created or restored (power `on` from `off`), together with the database's password | bump `db_password_version` in [`site/database.tf`](site/database.tf) |
| `townsquare-production/metrics-token` | `METRICS_TOKEN` | created | bump `metrics_token_version` (same file) |
| `townsquare-production/livekit` | the LiveKit API key and secret | created | bump `livekit_secret_version` in [`site/livekit.tf`](site/livekit.tf) |
| `townsquare-production/sandbox-accounts` | `SANDBOX_ACCOUNTS`: the accounts that may host [sandbox games](#the-bot-sandboxs-allow-list) | its value changes | change the `SANDBOX_ACCOUNTS` GitHub secret |

A bump goes out with a release like any change: the apply writes the new
value (for the database, to RDS and `DATABASE_URL` in the same apply; RDS
must be running, so release it with power `on`), LiveKit's task definition
carries the secret's version id so the same apply rolls LiveKit, and the
deploy's roll gives the game server the new values. Each power cycle
through `off` gives the database a new password the same way.

- **If the database password and `DATABASE_URL` ever disagree** (an apply
  that failed after setting the password and before writing the secret; the
  server logs `password authentication failed` and its tasks don't become
  healthy): bump `db_password_version` and release, with power `on`.
- **What stays in the state:** the origin-verify header (CloudFront and the
  ALB rule need it as a plain value, and anyone who can read their
  configuration can see it anyway) and the LiveKit API key, which isn't
  secret (every voice token carries it). The state bucket stays private,
  encrypted, TLS-only and versioned all the same.
- **The plan role** can list the secrets' versions (a refresh needs that),
  not read them: see [Security model](#security-model).

#### The bot sandbox's allow-list

Sandbox games with bots (#248, `server/README.md`, "Sandbox games and
bots") are only for the accounts in the game server's `SANDBOX_ACCOUNTS`.
In production that list is a **GitHub secret**, so no account id is ever
committed, and it isn't a generated value like the secrets above: the
`deploy`, `power` and `infra-plan` workflows pass it to Terraform as
`TF_VAR_sandbox_accounts` (a sensitive variable), and
[`site/sandbox.tf`](site/sandbox.tf) writes it write-only to
`townsquare-production/sandbox-accounts`, with a version derived from the
value: a plan shows only "(sensitive value)" changing, never the ids.
Without the secret the list is empty ("none"): nobody can host a sandbox.
Like `CLOUDFLARE_API_TOKEN_READ`, any same-repository pull request can
read it (see [Security model](#security-model)); an account id grants
nothing by itself.

To allow your account:

1. Find your account id: sign in on the site, open
   `https://<site>/api/me` in the same browser, and copy `id`.
2. GitHub: **Settings → Secrets and variables → Actions → Secrets tab →
   New repository secret**, name `SANDBOX_ACCOUNTS`, value the id (several:
   separated by commas). A repository secret, not an environment one: the
   plan workflow reads it too.
3. Release (a merge into `main`): the deploy's apply writes the new value
   and its roll restarts the server with it. The landing page then shows
   **Host a sandbox game** to that account. To change or empty the list,
   edit or delete the secret and release again.

### Updating the bootstrap stack

The bootstrap stack is changed by hand, like it was created. When
[`bootstrap/bootstrap.cfn.yml`](bootstrap/bootstrap.cfn.yml) changes (a pull
request says when; the change takes effect only once the stack is updated):

1. Download the file from `main` on GitHub (open it, then **Download raw
   file**).
2. AWS console, region **Canada (Central) ca-central-1** →
   **CloudFormation → Stacks → `townsquare-bootstrap` → Update** (if it
   offers *Make a direct update* or *Create a change set*, either works;
   these steps are the direct update).
3. **Prepare template:** *Replace existing template* → *Upload a template
   file* → **Choose file** → `bootstrap.cfn.yml` → **Next**.
4. **Parameters:** leave every value as it is → **Next**.
5. **Configure stack options:** leave as is → **Next**.
6. **Review:** check the **Changes** list says what the pull request said
   (normally *Modify* `PlanRole`, nothing replaced or removed), tick **I
   acknowledge that AWS CloudFormation might create IAM resources with
   custom names** → **Submit**.
7. Wait for `UPDATE_COMPLETE` (a minute). If it ends in
   `UPDATE_ROLLBACK_COMPLETE`, nothing changed: the **Events** tab says why.

The next plan comment on a release PR is the check that the plan role still
works.

## How requests flow

**The app.** CloudFront's default behaviour serves the private bucket through
Origin Access Control. The bucket policy lets only this distribution read it.
`index.html` is uploaded with `Cache-Control: no-cache` and hashed bundles as
immutable, so a deploy takes effect at once while bundles stay cached. A
CloudFront Function sends paths without a file extension to `/index.html` (the
SPA fallback); it runs only on this behaviour, so the API's 401s and 404s are
not rewritten.

**`/avatars/*`** goes to the avatars bucket, also through Origin Access
Control, read-only (GET and HEAD), cached with CachingOptimized and without
the SPA fallback, so a missing avatar is S3's 403, not `index.html`. See
[Avatars](#avatars).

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

## Why no NAT gateway

The task needs outbound HTTPS to pull its image from ECR, read its secrets,
write logs, store avatars in S3 and (for ECS Exec) talk to SSM. The usual setup puts it in a private
subnet behind a NAT gateway: about **USD 37/month** in ca-central-1 per AZ,
plus USD 0.05/GB. Interface VPC endpoints for those services (ecr.api,
ecr.dkr, secretsmanager, logs, ssmmessages) avoid the NAT but cost about
**USD 8/month each per AZ**, more than the NAT.

Instead the task runs in a **public subnet with a public IP** (USD 3.65/month)
and a security group that admits nothing but the ALB, so nothing on the
internet can connect to it; a public address without an inbound rule is no
more reachable than a private one. Image layers and avatars come through the
free S3 gateway endpoint. The database stays in private subnets with no internet route
at all. The trade-off: the task's outbound traffic isn't confined to AWS
endpoints (its security group allows 443 to anywhere), which a private
subnet with VPC endpoints and endpoint policies would give.

## Operations

### Changing infrastructure

Edit `infra/` (or `terraform.tfvars`) on a branch, PR into `develop`, then
release (`develop` → `main`). The release PR's plan comment is the review;
the merge applies it. Task settings (`site/ecs.tf`: environment, CPU, memory)
take effect in the same deploy, since the server job registers its revision
from the newest one Terraform made.

To re-run a deploy without a code change: **Actions → Deploy → Run workflow**,
branch `main`.

### Running `server/admin.js` (resetting a password) through ECS Exec

The service has ECS Exec enabled, and the container already has
`DATABASE_URL`. From **AWS CloudShell** (the terminal icon in the console's top
bar, region ca-central-1), which has the AWS CLI and your console credentials:

```shell
# ECS Exec needs the Session Manager plugin; if `session-manager-plugin` isn't
# found, install it (docs.aws.amazon.com: "Install the Session Manager plugin")
TASK=$(aws ecs list-tasks --region ca-central-1 --cluster townsquare-production \
  --service-name server --query 'taskArns[0]' --output text)
aws ecs execute-command --region ca-central-1 --cluster townsquare-production \
  --task "$TASK" --container server --interactive \
  --command "node admin.js reset-password someone@example.com"
```

It prompts twice for the new password (the session is interactive). The working
directory is `/app/server`. The same works for `--command "sh"` to look around.
(The `ecs_exec_example` output, in the deploy's `terraform apply` log, prints
these commands.)

### Rolling back

- **A bad release:** revert it. **Pull requests → the merged release PR →
  Revert** opens a PR into `main` that undoes it; its plan comment shows the
  infrastructure going back too. Merge it to deploy. Then merge `main` back
  into `develop` (or revert there too), so the next release doesn't bring the
  change back.
- **Just the server or app, fast:** **Actions → Deploy →** the last good run
  → re-run the `server` job (the jobs after it, `app` and `smoke`, re-run
  too). It reuses that run's image (tags are immutable) and Terraform
  outputs, without re-applying its Terraform. Or, for the server only: **ECS → Clusters →
  townsquare-production → Services → server → Update service →** pick the
  previous task definition revision → **Update**.
- **The app's files:** the bucket keeps overwritten and deleted files for 30
  days (versioning), if you need one back.
- **The database:** RDS point-in-time restore (**RDS → Databases →
  townsquare-production → Actions → Restore to point in time**) makes a new
  instance; point the `townsquare-production/database-url` secret at it and
  re-run the deploy.
- **Terraform state:** the state bucket is versioned (90 days of old
  versions), so a damaged state can be restored from **S3 → the bucket →
  `townsquare/production.tfstate` → Versions**.

### A stuck lock

A cancelled or crashed Deploy or Power run can leave
`townsquare/production.tfstate.tflock` in the state bucket; the next apply
then waits and fails with "state locked". (Pull request plans never lock:
they run with `-lock=false` and can't write the bucket.) Make sure no Deploy is running, then delete that object in **S3 →
the state bucket** (the console, as an administrator).

### Database access

Postgres is only reachable from the task's security group. For a `psql`
session, ECS Exec into the server (above) and use `node` with `pg`, or run a
one-off task in the same security group.

### Voice (LiveKit)

Voice chat (ADR 0001) runs on a self-hosted [LiveKit](https://livekit.io/)
server, [`site/livekit.tf`](site/livekit.tf). It exists only with
`livekit_enabled = true` in `terraform.tfvars` (on in production). With
`false` nothing of it exists, and the game server gets no `LIVEKIT_*`, so
the app hides voice.

```
browser --WSS 443------------> livekit.ottawaplaysbotc.com --+
browser --TURN/TLS 443-------> turn.ottawaplaysbotc.com -----+--> Elastic IP
browser --UDP 7882, TCP 7881 (media) -------------------------+    |
                                                                   v
          one c7g.large (ECS, EC2 launch type, host network, public subnet)
            Caddy (layer4): 443 by SNI -> LiveKit 7880 / TURN 5349
                            80 -> Let's Encrypt HTTP-01
            LiveKit: 7881/tcp, 7882/udp
LiveKit --POST /livekit/webhook--> CloudFront -> ALB -> game server
game server --HTTPS (RoomService API)--> livekit.ottawaplaysbotc.com
```

- **Why EC2, not Fargate.** WebRTC puts the server's public address in its
  ICE candidates, and DNS points at it, so it must be fixed: an Elastic IP
  (`--node-ip`). A Fargate task gets a new public IP on every start and
  can't hold an Elastic IP, and it can't raise the kernel's UDP buffers
  (LiveKit warns below 5 MB; the instance sets 5 MB). An NLB in front of
  Fargate costs about USD 20/month on its own.
- **TLS.** Caddy (LiveKit's `livekit/caddyl4` build) terminates TLS for both
  names and passes TURN a PROXY header, so TURN sees the client's address.
  Its certificates (Let's Encrypt, HTTP-01 on port 80) live on a 1 GiB
  encrypted EBS volume that outlives the instance, so power cycling never
  re-issues them (Let's Encrypt allows 5 duplicate certificates a week).
- **Images** are pinned by digest in `site/livekit.tf`. To upgrade, change
  tag and digest together; the next deploy rolls LiveKit.
- **Secrets.** Terraform generates the API key (`random_password`, in the
  state: it isn't secret) and the API secret (ephemeral and write-only, never
  in the state: [Secrets](#secrets)) and keeps them in Secrets Manager
  (`townsquare-production/livekit`), which feeds `LIVEKIT_KEYS` to LiveKit
  and `LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET` to the game server, with
  `LIVEKIT_URL=wss://livekit.ottawaplaysbotc.com`. LiveKit's task
  definition carries the secret's version id (`LIVEKIT_KEYS_VERSION`, which
  LiveKit ignores), so a new secret rolls LiveKit.
- **Webhook.** LiveKit posts `participant_joined` to
  `https://play.ottawaplaysbotc.com/livekit/webhook` (CloudFront's
  `/livekit/*` behaviour, uncached, to the ALB); the server verifies its
  signature.
- **Headers.** With voice, the CSP's `connect-src` adds
  `wss://livekit.ottawaplaysbotc.com` and `Permissions-Policy` allows
  `microphone=(self)`; everything else is unchanged.
- **Ports.** 443/tcp, 80/tcp (ACME), 7881/tcp, 7882/udp, from anywhere;
  and the TURN relay ports, 30000–30255/udp, only from the Elastic IP (and
  from LiveKit's own security group, in case AWS ever presents the private
  address instead). A
  browser behind TURN/TLS gets a relay port on the Elastic IP, and LiveKit
  (on the same instance) sends its media there: AWS routes an instance's
  packets to its own public address out through the internet gateway and
  back in, with the Elastic IP as the source. 256 ports cover ~20 people
  with two peer connections each and several reconnects (an old allocation
  lasts 10 minutes); LiveKit's default range, 30000–40000, isn't open.
- **No shell, a minimal role.** No SSH and no Session Manager. Containers
  on the host network can reach the instance metadata service (IMDSv2 is
  required, but that doesn't stop them), so the instance role has only what
  the ECS agent needs on this cluster: no logs, ECR (both images come from
  Docker Hub) or SSM. The execution role reads the LiveKit secret and writes
  to LiveKit's log group (the ECS AMI has the awslogs driver use it), and
  nothing else.
- **Deploys.** Terraform owns LiveKit's task definition, so the deploy's
  apply rolls it when its config or images change; the Deploy workflow's
  `livekit` job then waits until `https://livekit.ottawaplaysbotc.com/`
  answers 200. The AMI (the ECS-optimised AL2023 ARM64 one, from SSM) is
  read when the instance is created, so each power cycle picks up the newest.
- **Power.** Only `on` has the instance and the service; see
  [Power modes](#power-modes).
- **Logs:** CloudWatch `/ecs/townsquare-production/livekit` (streams
  `livekit/...` and `caddy/...`).

**Switching it on or off:** a pull request setting `livekit_enabled`, then
a release to `main`. Check the release PR's plan when switching it on: it
should **only create** (the Elastic IP, volume, secret, roles and their
policies, instance profile, security group and rules, task definition, log
group, instance, its attachments, service and the two DNS records) and
**update in place** the response headers policy, the CloudFront
distribution, the ALB rule, the server's execution role policy and the
deploy role policy. The only replacement is `aws_ecs_task_definition.server`:
Terraform's own revision of the game server, a placeholder the service
ignores, replaced because its container definitions gain `LIVEKIT_*`. The
Deploy workflow's roll (`ecs-roll.sh`) copies the family's newest revision,
which is that one, swaps in the image and rolls the service onto it, so the
server runs with `LIVEKIT_*`. Nothing else may be destroyed or replaced.
Switching it off destroys all of LiveKit, its Elastic IP and certificates
included. Without Cloudflare automation, add the two A records from the job
summary (`dns_records`) as soon as the Elastic IP exists: Caddy retries the
certificates until they resolve.

### First enable: what to expect and how to check

The first apply with `livekit_enabled = true` (and every power `on`) brings
LiveKit up in this order. Times are rough.

| Step | Takes | Done when |
| --- | --- | --- |
| 1. The apply creates the Elastic IP, volume, secret, DNS records, instance, EIP association, volume attachment and ECS service | 1–2 min | the deploy's `infra` job finishes (it doesn't wait for LiveKit) |
| 2. The instance boots; user data sets the UDP buffers, waits for the volume, formats it (first time only) and mounts it | 1–2 min | `cloud-final` finishes |
| 3. The ECS agent starts and registers the instance in the cluster | < 1 min | **ECS → townsquare-production → Infrastructure** lists one container instance |
| 4. ECS places the task and pulls both images from Docker Hub | 1–2 min | the `livekit` service shows 1/1 running |
| 5. Caddy gets both certificates over HTTP-01 (port 80), once `livekit.` and `turn.` resolve to the Elastic IP; later boots reuse them from the volume | under a minute when DNS is in place (seconds on later boots) | Caddy logs `certificate obtained successfully` for each name |
| 6. LiveKit answers through Caddy | immediately after 5 | `curl https://livekit.ottawaplaysbotc.com/` prints `OK` |

So about **5–8 minutes** in all. The deploy's `livekit` job (and Power
`on`) waits up to 20 minutes for steps 3–6. Meanwhile the game server may
already have voice: joining shows "Voice chat is unavailable right now"
until LiveKit answers, then works when pressed again.

**Where to look:**

- **The deploy's `livekit` job log:** the service's state every 15 s, then
  the HTTPS status every 10 s.
- **ECS → townsquare-production → livekit → Events:** "unable to place a
  task" means no instance is registered yet (step 3); a task stopping over
  and over means a container exits (see its logs).
- **CloudWatch Logs `/ecs/townsquare-production/livekit`:** `caddy/...`
  streams (certificates, TLS) and `livekit/...` (server start, ports, the
  node IP it advertises, webhook errors).
- **The instance's boot:** EC2 → `townsquare-production-livekit` →
  Actions → Monitor and troubleshoot → **Get system log** (or `aws ec2
  get-console-output --latest --instance-id ...`). It shows the user data's
  output: `livekit: ...; not starting ECS` means the volume wasn't attached
  or couldn't be mounted. There is no shell on the instance (no SSH or
  Session Manager, on purpose); if one is ever needed, attach
  `AmazonSSMManagedInstanceCore` to its role in a pull request, and remove
  it afterwards.

**When certificates fail:** Caddy logs `could not get certificate from
issuer` or `challenge failed` with the reason, and HTTPS to either name
fails the TLS handshake (`curl` says `tlsv1 alert internal error`, or the
browser shows a protocol error), while ECS shows the task running. Usual
causes: the A records don't point at the Elastic IP yet (`dig +short
livekit.ottawaplaysbotc.com` must print it; without Cloudflare automation,
add them from the deploy summary), they're proxied (orange cloud: must be
grey), or port 80 is blocked. Caddy retries by itself with backoff, so fix
the cause and wait, rather than restarting it in a loop.

**Let's Encrypt rate limits** to keep in mind: 5 certificates for the same
set of names per week, 5 failed validations per name per hour, and 50
certificates per registered domain per week. The certificate volume is what
keeps power cycling and instance replacement inside them: if it were ever
lost or recreated, every boot would issue again. A failing setup burns the
failed-validation limit quickly, so don't keep restarting the task while
DNS is wrong.

**Testing voice in production:**

1. Two accounts, two devices: a laptop browser and a phone **on mobile data**
   (a different network, so the media really crosses the internet). Open the
   same live game, press the microphone button on both, allow the
   microphone, and check that each hears the other and the speaking ring
   lights up.
2. Privacy: with a third person, start a private conversation between two of
   them and check the third stops hearing them within a second, and hears
   them again when they return to the town square.
3. The path: in Chrome, `chrome://webrtc-internals` → the peer connection →
   the selected candidate pair. Normally it's `udp` to the Elastic IP on port
   7882 (or `tcp` on 7881 where UDP is blocked).
4. **TURN/TLS** (networks that only allow HTTPS): force relaying, and check
   the selected pair becomes a `relay` candidate over `tls` to
   `turn.ottawaplaysbotc.com:443`. Either:
   - block the media ports: on a laptop, a firewall rule that drops outbound
     UDP and TCP 7881 to the Elastic IP (macOS: `pf`; Windows: Defender
     Firewall), or a guest or corporate network that blocks UDP; or
   - force relay in the browser (the surest test: nothing but TURN/TLS is
     allowed), with LiveKit's connect option
     `rtcConfig: { iceTransportPolicy: "relay" }`. The app doesn't expose
     it, so in Chrome:
     1. open the live game, then DevTools → Sources;
     2. find the deployed bundle (`assets/index-*.js`), right-click →
        **Override content**, and search it for `autoSubscribe:!1` (the
        minified `room.connect(url, token, { autoSubscribe: false })` in
        `src/game/voice/voiceClient.ts`);
     3. change it to
        `autoSubscribe:!1,rtcConfig:{iceTransportPolicy:"relay"}`, save,
        and reload the page with DevTools open;
     4. join voice. Remove the override afterwards (Sources → Overrides).

     (The server only admits its own origin, so a local build can't simply
     be pointed at production.)

   Then check the media really flows over the relay, in both directions: in
   `chrome://webrtc-internals`, the selected pair's local candidate is
   `relay` (`relayProtocol: tls`), with a relay port in 30000–30255; the
   `inbound-rtp` audio stats' `bytesReceived` and `packetsReceived` keep
   rising (you hear the other person) and so do `outbound-rtp`'s (they hear
   you). If the pair connects but `inbound-rtp` stays at zero, LiveKit's
   packets to the relay port are being dropped: check the security group's
   two relay rules (from the Elastic IP, and from its own group).
5. The webhook: the server's logs (CloudWatch, `/ecs/townsquare-production/server`)
   show no `401` for `/livekit/webhook`, and someone who isn't allowed in a
   room is removed at once, not after the 20 s sweep.

### Avatars

Players can upload their own avatar (#150). The game server stores it in
S3, [`site/avatars.tf`](site/avatars.tf), and browsers load it from this
site's own origin, so the CSP's `img-src 'self'` covers it. The built-in
avatars aren't in the bucket: they ship with the app, under
`/static/avatars/`.

```
browser --GET /avatars/<hash>.webp--> CloudFront --OAC--> townsquare-production-avatars-009960124252
game server --PutObject / GetObject / DeleteObject avatars/*--> the same bucket (task role)
```

- **The bucket** (`townsquare-production-avatars-<account id>`) is private
  like the app's: public access blocked, ACLs off, SSE-S3, TLS only. Its
  policy lets this distribution `GetObject` under `avatars/` and nothing
  else. Keys are `avatars/<32 hex>.webp` and `avatars/<32 hex>-still.webp`,
  named by their content and uploaded with `Cache-Control: public,
  max-age=31536000, immutable`, so the bucket isn't versioned: an object
  is never overwritten with other bytes, and one the server deletes is
  meant to be gone. Incomplete multipart uploads are cleaned up after 7
  days.
- **CloudFront's `/avatars/*`** behaviour sends the path as the key, GET and
  HEAD only, cached (CachingOptimized follows the objects' headers), with
  the security headers and without the SPA fallback. WebP is already
  compressed, so CloudFront doesn't compress it again.
- **The task role** may `PutObject`, `GetObject` and `DeleteObject` on
  `avatars/*` only. Without `ListBucket`, S3 answers a missing key with 403
  `AccessDenied` instead of 404; the server treats that as missing.
- **The server** gets `AVATAR_BUCKET` (the bucket's name) and
  `AVATAR_BUCKET_REGION` (`ca-central-1`) and uses the task role's
  credentials. Without `AVATAR_BUCKET` (local development) it doesn't use
  S3 ([`server/config.js`](../server/config.js)).
- **Deleting doesn't purge CloudFront.** An avatar the server deletes can
  still be served from CloudFront's edge caches, to anyone with its URL,
  until they evict it. To remove one at once (a reported image):
  **CloudFront → the distribution → Invalidations →** `/avatars/<key>`.
- **Every power mode keeps it.** Avatars are user data, like the
  database, and nothing about them costs money while idle, so the bucket,
  its behaviour and the role's permission exist in `on`, `idle` and `off`.
  The Deploy workflow never touches it (it syncs only the app bucket).
- **It survives `terraform destroy`.** Unlike the app bucket, it has no
  `force_destroy`: uploads can't be rebuilt from git, so Terraform refuses
  to delete it while it holds anything. Power switches never delete it;
  only [Teardown](#teardown) does, after emptying it.
- **Cost:** pennies. Each avatar is two small WebP files (tens of KB), USD
  0.025/GB-month in S3, and CloudFront caches them.

### Testing Terraform changes without AWS

`terraform -chdir=infra init -backend=false && terraform -chdir=infra test`
runs [`tests/`](tests) with mocked providers (no credentials): what each
phase creates ([`phases.tftest.hcl`](tests/phases.tftest.hcl)) and what each
power mode keeps ([`power.tftest.hcl`](tests/power.tftest.hcl),
[`power-site.tftest.hcl`](tests/power-site.tftest.hcl)), and LiveKit in
every mode, on and off ([`livekit.tftest.hcl`](tests/livekit.tftest.hcl),
[`livekit-site.tftest.hcl`](tests/livekit-site.tftest.hcl)), and the
avatars bucket in every mode
([`avatars.tftest.hcl`](tests/avatars.tftest.hcl)), and that no secret
reaches the state ([`secrets.tftest.hcl`](tests/secrets.tftest.hcl)). The
plan workflow runs it too.

## Cost (rough, USD/month, ca-central-1, light traffic)

| Item | `on` | `idle` | `off` |
| --- | --- | --- | --- |
| ALB (hourly + a little LCU) | ~20 | – (destroyed) | – (destroyed) |
| Public IPv4: the task, and the ALB's two | ~11 | – | – |
| Fargate ARM64, 0.25 vCPU / 1 GiB, one task | ~9 | – | – |
| RDS db.t4g.micro, single AZ: the instance | ~13 | – (stopped) | – (deleted) |
| RDS: 20 GiB gp3 (backups within the free allocation) | ~3 | ~3 | – (the snapshot: cents) |
| Secrets Manager: 2 secrets (`DATABASE_URL`, `METRICS_TOKEN`), USD 0.40 each | ~0.80 | ~0.80 | ~0.80 |
| CloudFront, S3 (the app, avatars), ECR (20 images), CloudWatch Logs, state bucket | ~1–3 | ~1–3 | ~1–3 |
| **Total** | **~USD 60** | **~USD 5** | **~USD 2–4** |

With voice (`livekit_enabled = true`), LiveKit adds:

| Item | `on` | `idle` / `off` |
| --- | --- | --- |
| EC2 c7g.large (USD 0.0725/hour) | ~52.90 | – (destroyed) |
| Its 30 GiB gp3 root volume | ~2.65 | – (destroyed) |
| Elastic IP (public IPv4, billed attached or not) | ~3.65 | ~3.65 |
| Certificate volume, 1 GiB gp3 | ~0.09 | ~0.09 |
| Secrets Manager (1 secret) | ~0.40 | ~0.40 |
| CloudWatch Logs | cents | – |
| **LiveKit total** | **~USD 60** | **~USD 4.15** |

Plus data out, USD 0.09/GB after the first 100 GB a month (shared with the
account): audio is about 40 kbit/s per stream a listener receives, so a
3-hour game of 15 players hearing about 10 others each is roughly 10 GB
(~USD 1). Cameras (#129) cost far more: about 15–20 GB an hour (~USD 1.50)
for 15 players watching each other's small tiles, about 54 GB an hour if
everyone took the large layer.

### Sizing LiveKit

The instance is the largest single item while power is `on`: a c7g.large
(`livekit_instance_type`, 2 vCPUs, not burstable), because the video load
check in `spikes/livekit/RESULTS.md` put 15 cameras at 0.65 to 3 Graviton
vCPUs, beyond a t4g.small's 0.4 vCPU baseline. It stays the default until
real games say otherwise. The options, all ARM64 (USD/month while `on`,
ca-central-1, rough):

| `livekit_instance_type` | vCPUs | ~USD/month | Fits |
| --- | --- | --- | --- |
| `c7g.large` (default) | 2, sustained | ~53 | 15 players with cameras, the load check's worst case |
| `c7g.medium` | 1, sustained | ~26 | cameras for smaller games, or 15 with the small layer only; the load check's low end (0.65 vCPU) fits, its high end doesn't |
| `t4g.small` | 2, burstable, 0.4 sustained | ~13 | voice only: audio for 15 is a fraction of a vCPU |

- **Right-size from real games.** After a few game nights with cameras,
  look at **CloudWatch → Metrics → EC2 → Per-Instance Metrics →
  `CPUUtilization`** for `townsquare-production-livekit` (Maximum, 1-minute
  periods, over a game). On a c7g.large, peaks well under 50% mean a
  c7g.medium would have kept up. On a t4g, also watch `CPUCreditBalance`:
  if it runs down during a game, the instance is throttled to its baseline.
- **Changing it:** a pull request setting `livekit_instance_type` in
  [`terraform.tfvars`](terraform.tfvars), then a release. Release it while
  power is `idle` or `off` (the next `on` creates the instance at the new
  size); while `on`, the apply stops the instance to resize it, so voice
  and cameras drop for a few minutes.
- **Not built: a voice-only power setting.** A mode between `on` and `idle`
  (say `on` with `voice_only`) could choose `t4g.small` on nights without
  cameras and `c7g.large` otherwise, with the Power workflow switching it.
  Worth it only if camera nights turn out rare; the instance only bills
  while `on` anyway.

Phase 1 (certificates only) costs nothing. CloudFront's free tier (1 TB and
10 million requests a month) covers this app. The largest items are the
ALB, the public addresses and RDS: [power modes](#power-modes) cut them
between game nights.

## Power modes

Between game nights the backend can be switched down to save money, and back
up when it's needed. The app (CloudFront and S3) stays up in every mode, and
the **offline grimoire keeps working**; only live games (accounts, hosting,
joining) need the backend.

| Mode | What runs | Saves (of ~USD 60/month) | Back `on` in |
| --- | --- | --- | --- |
| `on` | everything | – | – |
| `idle` | what `off` keeps, and the database, **stopped** (storage still billed); no ALB, no ECS service | ~USD 55 (the ALB and its addresses, Fargate, the task's address, RDS compute): **~5 left** | ~10–15 minutes (start the database, create the ALB, start a task) |
| `off` | CloudFront, S3 (the app, and players' avatars), ECR, secrets, certificates, the VPC, logs, the ECS cluster and task definitions, the database's snapshot | almost everything: **a few dollars** left (S3, CloudFront, ECR, secrets, the snapshot) | ~20–30 minutes (restore the database from its snapshot, create the ALB) |

`idle` and `off` differ only in the database: stopped (quick to start, a
few dollars of storage, restarted by AWS after 7 days and re-stopped by the
daily check) or deleted after a snapshot (slower to restore). Neither has
an ALB: it is created again, with its `play-origin` record, when power
comes `on`.

**With voice** (`livekit_enabled`), LiveKit is fully down in `idle` and
`off`: its instance (and root volume), the Elastic IP's association, the
certificate volume's attachment and its ECS service are destroyed, and
nothing else runs in their place. What stays: the **Elastic IP** (so the
`livekit` and `turn` DNS records, which also stay, never change), the
**certificate volume**, the **secret**, the security group, roles, log
group and task definition; about USD 4.15/month (see Cost). Power `on`
creates them again in the same run, waits until
`https://livekit.ottawaplaysbotc.com/` answers, then rolls the game server.
Deploys while `idle` or `off` never create LiveKit, and the daily recheck
reports a LiveKit instance that exists outside `on`. While LiveKit is down
and the game server up (during a switch), the voice button tries, then
says "Voice chat is unavailable right now".

> [!WARNING]
> Switching to `idle` or `off` **disconnects every live game**. Games are
> saved in the database, so they resume (reloading the page rejoins) once
> power is back `on`. Check nobody is playing first.

### Switching

**Actions → Power → Run workflow**, set **"Use workflow from" to `main`** (the default is `develop`, where the run fails with "Run this from main" and changes nothing), pick the mode; or:

```sh
gh workflow run power.yml --ref main -f mode=idle   # or on, off
gh run watch "$(gh run list -w power.yml -L 1 --json databaseId -q '.[0].databaseId')"
```

The run's summary has the Terraform plan it applied and what happened. It
runs in the `production` environment with the apply role, one at a time with
deploys. Normally no pull request is involved.

The mode is stored next to the Terraform state, in
`s3://<TF_STATE_BUCKET>/townsquare/production.power.json`
([`power-state.sh`](../.github/scripts/power-state.sh)); no object means `on`.
Every **Deploy** and **plan comment** reads it, so a release keeps the site
idle or off: it still uploads the app and pushes the server image, but
doesn't start the server, and skips the smoke test. Terraform's `power`
variable (`on`, `idle`, `off`) is never set in `terraform.tfvars`.

What each switch does, in order:

- **→ `idle`:** plan; store the mode; scale the service to 0 and wait; apply,
  which destroys the ECS service, the ALB, its listener, rule and target
  group and the `play-origin` record (CloudFront then shows `closed.html`);
  stop the database and wait until it's stopped.
- **→ `on`** from `idle`: register a task definition revision with this
  commit's image (or the newest in ECR); plan; store the mode; start the
  database and wait; apply, which recreates the ALB and its record and
  creates the ECS service on that revision; roll the service onto the image
  and wait for that deployment.
- **→ `off`:** start the database if it's stopped (RDS can't modify a stopped
  instance); a first apply, targeted at the database (skipped if it isn't
  in the state), names the final snapshot
  `townsquare-production-power-off-<UTC time>-<run id>-<attempt>` and lifts
  its deletion protection; plan; store the mode (with the snapshot's
  name); scale the service to 0 (if there is one); apply, which destroys
  the ECS service, the ALB, its listener, rule and target group and the
  `play-origin` record (if power was `on`), and deletes the database after
  its final snapshot; check the snapshot is available. (The ALB has no
  deletion protection: every switch to `idle` or `off` deletes it.)
- **→ `on`** from `off`: find the newest `townsquare-production-power-off-*`
  snapshot (it refuses to go on without one rather than create an empty
  database); register a task definition revision with this commit's image
  (or the newest in ECR); plan; store the mode; apply, which recreates the
  ALB and its record, restores the database from the snapshot under the
  same name, and creates the ECS service on that revision (never on
  Terraform's own, whose `:initial` image doesn't exist); then roll the
  service as above.

Every Power plan goes through a guard
([`check-db-plan.sh`](../.github/scripts/check-db-plan.sh)) before it is
applied: it may delete the database only in `off`, with the named final
snapshot and never skipping it, may create it only from the restore
snapshot, and may never replace it. The targeted `off` apply may only
update in place. A second guard
([`check-livekit-plan.sh`](../.github/scripts/check-livekit-plan.sh))
refuses a plan that would delete or replace LiveKit's Elastic IP,
certificate volume, secret or DNS records: a switch only starts or stops
its compute.

**AWS starts a stopped database again after 7 days.** A daily schedule in
`power.yml` (on `develop`, the default branch) dispatches `power.yml` on
`main` with `mode=recheck`, which, in the same concurrency group as
switches and deploys, reads the stored mode and the database's status and
stops it only if the mode is `idle` and the database is `available`.
(GitHub turns off schedules in a repository with no activity for 60 days;
for long breaks, use `off`.)

### While the backend is down

- **`idle` and `off`:** there is no ALB and `play-origin` doesn't resolve,
  so CloudFront answers 502 (or 504) and shows
  [`closed.html`](../public/closed.html) ("The town square is closed"),
  cached for 10 seconds. Only 502 and 504 get the page: the server
  answers 503 JSON itself (`busy`, `accounts_unavailable`), which the app
  reads.
- **The app** notices when `/api/me` or the live-game socket can't reach the
  server (a network error or a 5xx, not a 401), says "Live games are offline
  right now; the offline grimoire still works", and doesn't offer sign-in or
  hosting until the server answers again.

### Snapshots and restoring

- Every `off` takes a **new** final snapshot with a unique name; old ones are
  never deleted automatically. Delete old ones in **RDS → Snapshots** once a
  later `off`/`on` cycle has worked (each costs storage, USD 0.095/GB-month
  of data, cents for this database). Automated backups are also kept for
  their 7-day retention after a deletion.
- `on` restores the **newest available** power-off snapshot, under the same
  identifier (`townsquare-production`), so the database's address and user
  stay the same. The same apply gives it a new password and writes the
  `DATABASE_URL` secret with it ([Secrets](#secrets)), before the ECS
  service starts a task. Terraform passes
  the snapshot as `snapshot_identifier` only when it creates the instance;
  changes to it are ignored afterwards, so it never replaces the database.
- Anything written after the snapshot is lost, which is why the server is
  stopped first.
- If a Deploy finds no database while power is `on` or `idle` but a
  power-off snapshot exists, it restores that snapshot too instead of
  creating an empty database (with a warning).
- The ALB's certificate (`play-origin`) stays while the ALB is gone (`idle`
  and `off`), but ACM only renews certificates that are in use, starting 60
  days before expiry (13 months after issue). With the ALB gone between
  game nights, the renewal may not happen: in that window, check the
  certificate's status in **Certificate Manager** (ca-central-1) after a
  power-on, and before switching on after a long `idle` or `off`.

### Queued runs

Power runs, the daily check and deploys share one concurrency group
(`deploy-production`): one runs at a time and none is cancelled halfway.
But GitHub keeps only **one pending** run per group: if a Power run is
waiting behind a deploy and another run is queued, the waiting one is
cancelled. After starting a switch, check the **Actions** tab that it ran,
and run it again if it was cancelled.

### If a switch fails

The mode is stored before the main apply, so a following Deploy keeps the
new mode rather than undoing a half-done switch. Fix the cause (the run's
log), then run Power with the same mode again: each step checks the current
state (a database that's already stopped or gone, a snapshot that already
exists) before acting.

## Teardown

All through pull requests, like any change:

1. **Allow deletion.** In `terraform.tfvars` add `deletion_protection = false`;
   release it (the plan shows RDS losing deletion protection).
   Then **empty the avatars bucket**, which Terraform won't delete while it
   holds anything ([Avatars](#avatars)): download it first if the uploads
   should be kept, then, from CloudShell,
   `aws s3 rm s3://townsquare-production-avatars-009960124252 --recursive`
   (or **S3 → the bucket → Empty**). Uploads after this are lost too, so
   switch power `off` first.
2. **Destroy the site.** Set `site_enabled = false`; release it. The plan
   comment lists every resource being destroyed. On merge, RDS takes a final
   snapshot (`townsquare-production-final`); the app bucket, the (empty)
   avatars bucket and ECR images go with the stack. Secrets are deleted after a 7-day recovery window. Only
   the two certificates (free) remain, and with Cloudflare, their validation
   records.
3. **Remove DNS:** the `play` and `play-origin` CNAMEs (and the `livekit`
   and `turn` A records) (by hand; Terraform
   already removed them with Cloudflare), and the validation records if you
   won't come back.
4. **Stop the workflows:** delete the `TF_*` repository variables (both
   workflows then skip), and the Cloudflare secrets and variable.
5. **The bootstrap:** **CloudFormation → townsquare-bootstrap → Delete**
   (turn off termination protection first, if set). The state bucket is kept
   on purpose; empty and delete it by hand (**S3 → the bucket → Empty**, then
   **Delete**) once you're sure. The two certificates can be deleted in
   **Certificate Manager** (us-east-1 and ca-central-1) once nothing uses them,
   and the final RDS snapshot in **RDS → Snapshots**.

## Break glass: running Terraform by hand

Not part of the normal flow. If CI is unavailable and something must change,
an administrator can, from CloudShell or a workstation with Terraform 1.11+
(the workflows use the version in `.github/production.env`):

```shell
cd infra
cp backend.hcl.example backend.hcl
terraform init -backend-config=backend.hcl
terraform plan
```

The `townsquare-workload-boundary` doesn't apply to your own administrator
credentials, so be careful. Bring `main` back in line with whatever you
changed, or the next deploy undoes it.
