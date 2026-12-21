#!/usr/bin/env bash
# Setup wizard for the Docker Compose stack (#326; README.md next to this
# file). It asks for your domain, whether you want voice and whether to send
# email (#331: verification and reset links, through your SMTP server),
# writes .env
# from .env.example with strong random secrets, prints the DNS records and
# firewall ports you need, and offers to start the stack and check it.
#
#   ./setup.sh                      # asks
#   ./setup.sh --non-interactive --domain play.example.com [--voice]
#
# Run it again to change the answers: it keeps the secrets already in .env
# (the database volume keeps the password it was created with), and never
# overwrites .env without asking (or --force). Secrets are never printed:
# they are in .env (readable only by you).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
TEMPLATE="$SCRIPT_DIR/.env.example"

usage() {
  cat <<'EOF'
Usage: setup.sh [options]

Writes .env for the Docker Compose stack, from .env.example, with random
secrets; prints the DNS records and firewall ports; offers to start it.

Options:
  --domain DOMAIN          the domain players open (SITE_DOMAIN)
  --email EMAIL            an email for Let's Encrypt (optional)
  --voice | --no-voice     run LiveKit for voice and video (default: no)
  --livekit-domain DOMAIN  LiveKit's domain (default: livekit.DOMAIN)
  --turn-domain DOMAIN     TURN's domain (default: turn.DOMAIN)
  --set KEY=VALUE          another .env setting (repeatable), e.g.
                           --set HTTPS_PORT=8443 --set TOWNSQUARE_VERSION=v...
  --env-file PATH          where to write (default: .env next to this script)
  --force                  overwrite an existing .env without asking (its
                           secrets are kept)
  --start | --no-start     start the stack and check it afterwards (default:
                           ask; --no-start when non-interactive)
  -n, --non-interactive    ask nothing (also SETUP_NONINTERACTIVE=1); needs
                           --domain
  -h, --help               this help

Exit codes: 0 done, 1 failed (or .env exists and wasn't overwritten),
2 bad arguments.
EOF
}

die() {
  printf 'setup.sh: %s\n' "$1" >&2
  exit "${2:-1}"
}

# --- Arguments -------------------------------------------------------------------

DOMAIN=""
EMAIL=""
VOICE=""
LIVEKIT_DOMAIN=""
TURN_DOMAIN=""
ENV_FILE="$SCRIPT_DIR/.env"
FORCE=0
START=""
INTERACTIVE=1
EXTRA=()
if [ "${SETUP_NONINTERACTIVE:-}" = "1" ]; then INTERACTIVE=0; fi

need_value() {
  if [ "$#" -lt 2 ] || [ -z "$2" ]; then die "$1 needs a value" 2; fi
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --domain) need_value "$@"; DOMAIN="$2"; shift 2 ;;
    --email) need_value "$@"; EMAIL="$2"; shift 2 ;;
    --voice) VOICE=yes; shift ;;
    --no-voice) VOICE=no; shift ;;
    --livekit-domain) need_value "$@"; LIVEKIT_DOMAIN="$2"; shift 2 ;;
    --turn-domain) need_value "$@"; TURN_DOMAIN="$2"; shift 2 ;;
    --set) need_value "$@"; EXTRA+=("$2"); shift 2 ;;
    --env-file) need_value "$@"; ENV_FILE="$2"; shift 2 ;;
    --force) FORCE=1; shift ;;
    --start) START=yes; shift ;;
    --no-start) START=no; shift ;;
    -n | --non-interactive) INTERACTIVE=0; shift ;;
    -h | --help) usage; exit 0 ;;
    *) usage >&2; die "unknown option: $1" 2 ;;
  esac
done

if [ "$INTERACTIVE" = 1 ] && [ ! -t 0 ]; then
  die "standard input is not a terminal: pass --non-interactive (and --domain)" 2
fi
[ -f "$TEMPLATE" ] || die "$TEMPLATE is missing: run this from a checkout of the repository"

# --- Helpers ---------------------------------------------------------------------

# a host name: letters, digits and hyphens in dot-separated labels
DOMAIN_RE='^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$'
valid_domain() {
  [[ $1 =~ $DOMAIN_RE ]]
}

EMAIL_RE='^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
valid_email() {
  [[ $1 =~ $EMAIL_RE ]]
}

SETTING_RE='^[A-Z][A-Z0-9_]*='

# the value of KEY in an env file (the last uncommented KEY=), or nothing.
# The file is read, never sourced.
env_value() {
  [ -f "$2" ] || return 0
  { grep -E "^$1=" "$2" || true; } | tail -n 1 | cut -d= -f2-
}

# $1 random bytes as hex: openssl, or the kernel's random device
random_hex() {
  local hex
  if command -v openssl >/dev/null 2>&1; then
    hex="$(openssl rand -hex "$1")"
  else
    hex="$(od -An -tx1 -N"$1" /dev/urandom | tr -d ' \n')"
  fi
  [ "${#hex}" -eq $(($1 * 2)) ] || die "could not make a random secret"
  printf '%s' "$hex"
}

# ask VAR "question" [default]: a line from the terminal into VAR
ask() {
  local answer
  if [ -n "${3:-}" ]; then
    read -r -p "$2 [$3]: " answer || die "cancelled"
    answer="${answer:-$3}"
  else
    read -r -p "$2: " answer || die "cancelled"
  fi
  printf -v "$1" '%s' "$answer"
}

# ask_secret VAR "question": a line from the terminal into VAR, not echoed
# (stty, as read -s doesn't hide it on every bash)
ask_secret() {
  local answer status=0
  printf '%s: ' "$2"
  stty -echo 2>/dev/null || true
  IFS= read -r answer || status=$?
  stty echo 2>/dev/null || true
  echo
  [ "$status" = 0 ] || die "cancelled"
  printf -v "$1" '%s' "$answer"
}

# yes_no "question" default(y|n): succeeds for yes
yes_no() {
  local answer hint="y/N"
  if [ "$2" = y ]; then hint="Y/n"; fi
  while true; do
    read -r -p "$1 [$hint]: " answer || die "cancelled"
    case "${answer:-$2}" in
      [Yy] | [Yy][Ee][Ss]) return 0 ;;
      [Nn] | [Nn][Oo]) return 1 ;;
    esac
  done
}

# --- An existing .env ------------------------------------------------------------

WRITE=1
if [ -e "$ENV_FILE" ]; then
  if [ "$FORCE" = 1 ]; then
    :
  elif [ "$INTERACTIVE" = 1 ]; then
    echo "$ENV_FILE already exists."
    if ! yes_no "Overwrite it? (Its secrets are kept; the old file is saved as $(basename "$ENV_FILE").bak)" n; then
      WRITE=0
    fi
  else
    die "$ENV_FILE already exists: pass --force to overwrite it (its secrets are kept), or remove it"
  fi
fi

# the old answers are the defaults
OLD_DOMAIN="$(env_value SITE_DOMAIN "$ENV_FILE")"
OLD_EMAIL="$(env_value CADDY_GLOBAL_OPTIONS "$ENV_FILE" | sed -n 's/^email \([^ ]*\)$/\1/p')"
OLD_VOICE=no
if [ -n "$(env_value LIVEKIT_API_KEY "$ENV_FILE")" ]; then OLD_VOICE=yes; fi
OLD_SMTP=no
if [ -n "$(env_value SMTP_HOST "$ENV_FILE")" ]; then OLD_SMTP=yes; fi
SMTP_KEYS="SMTP_HOST SMTP_PORT SMTP_TLS SMTP_USER SMTP_PASSWORD EMAIL_FROM"
SMTP_SETTINGS=()

# a value as .env holds it: in single quotes unless it is plain (compose
# would expand $ and cut at " #" otherwise). A single quote can't be
# written that way: put the value in .env by hand.
env_quote() {
  if [[ $1 =~ ^[A-Za-z0-9._@+:/=-]*$ ]]; then
    printf '%s' "$1"
  elif [[ $1 == *"'"* ]]; then
    return 1
  else
    printf "'%s'" "$1"
  fi
}

# an .env value without its single quotes, to show as a default
env_unquote() {
  local value="$1"
  value="${value#\'}"
  printf '%s' "${value%\'}"
}

# --- The answers -----------------------------------------------------------------

if [ "$WRITE" = 1 ]; then
  if [ -z "$DOMAIN" ]; then
    if [ "$INTERACTIVE" = 0 ]; then die "--domain is required with --non-interactive" 2; fi
    echo "The domain players open, e.g. play.example.com (its DNS must point at this machine)."
    while true; do
      ask DOMAIN "Domain" "$OLD_DOMAIN"
      if valid_domain "$DOMAIN"; then break; fi
      echo "  \"$DOMAIN\" is not a domain name (no https://, no path)."
    done
  fi
  valid_domain "$DOMAIN" || die "\"$DOMAIN\" is not a domain name (no https://, no path)" 2

  if [ -z "$EMAIL" ] && [ "$INTERACTIVE" = 1 ]; then
    echo "An email for Let's Encrypt's expiry warnings (optional: leave empty for none)."
    while true; do
      ask EMAIL "Email" "$OLD_EMAIL"
      if [ -z "$EMAIL" ] || valid_email "$EMAIL"; then break; fi
      echo "  \"$EMAIL\" is not an email address."
    done
  fi
  if [ -n "$EMAIL" ]; then valid_email "$EMAIL" || die "\"$EMAIL\" is not an email address" 2; fi

  if [ -z "$VOICE" ]; then
    if [ "$INTERACTIVE" = 1 ]; then
      echo "Voice and video run a LiveKit server on this machine: it needs a public IP"
      echo "address, two more DNS records and two more open ports (README.md)."
      if yes_no "Set up voice and video?" "$([ "$OLD_VOICE" = yes ] && echo y || echo n)"; then
        VOICE=yes
      else
        VOICE=no
      fi
    else
      VOICE=no
    fi
  fi

  if [ "$VOICE" = yes ]; then
    old_livekit="$(env_value LIVEKIT_DOMAIN "$ENV_FILE")"
    old_turn="$(env_value TURN_DOMAIN "$ENV_FILE")"
    if [ -z "$LIVEKIT_DOMAIN" ]; then
      LIVEKIT_DOMAIN="${old_livekit:-livekit.$DOMAIN}"
      if [ "$INTERACTIVE" = 1 ]; then ask LIVEKIT_DOMAIN "LiveKit's domain" "$LIVEKIT_DOMAIN"; fi
    fi
    if [ -z "$TURN_DOMAIN" ]; then
      TURN_DOMAIN="${old_turn:-turn.$DOMAIN}"
      if [ "$INTERACTIVE" = 1 ]; then ask TURN_DOMAIN "TURN's domain" "$TURN_DOMAIN"; fi
    fi
    valid_domain "$LIVEKIT_DOMAIN" || die "\"$LIVEKIT_DOMAIN\" is not a domain name" 2
    valid_domain "$TURN_DOMAIN" || die "\"$TURN_DOMAIN\" is not a domain name" 2
  fi

  # email (#331): asked on a terminal; otherwise the old
  # .env's SMTP_* settings are kept (--set changes them)
  if [ "$INTERACTIVE" = 1 ]; then
    echo "Email (address verification and password-reset links) needs an SMTP"
    echo "server to send through (your mail provider's, or a service such as"
    echo "Postmark, Mailgun or SES)."
    if yes_no "Send email?" "$([ "$OLD_SMTP" = yes ] && echo y || echo n)"; then
      old() { env_unquote "$(env_value "$1" "$ENV_FILE")"; }
      # set by ask (printf -v)
      smtp_host="" smtp_tls="" smtp_port="" smtp_user="" smtp_from=""
      ask smtp_host "SMTP server" "$(old SMTP_HOST)"
      [ -n "$smtp_host" ] || die "an SMTP server is needed to send email" 2
      while true; do
        ask smtp_tls "Encryption: starttls, tls (port 465) or none (local relay only)" "$(old SMTP_TLS | grep . || echo starttls)"
        case "$smtp_tls" in starttls | tls | none) break ;; esac
        echo "  starttls, tls or none."
      done
      default_port=587
      if [ "$smtp_tls" = tls ]; then default_port=465; elif [ "$smtp_tls" = none ]; then default_port=25; fi
      while true; do
        ask smtp_port "SMTP port" "$(old SMTP_PORT | grep . || echo "$default_port")"
        if [[ $smtp_port =~ ^[0-9]+$ ]] && [ "$smtp_port" -ge 1 ] && [ "$smtp_port" -le 65535 ]; then break; fi
        echo "  a port number."
      done
      ask smtp_user "SMTP user (empty for none)" "$(old SMTP_USER)"
      smtp_password=""
      if [ -n "$smtp_user" ]; then
        ask_secret smtp_password "SMTP password (not shown; empty keeps the one in .env)"
      fi
      while true; do
        ask smtp_from "Sender address" "$(old EMAIL_FROM | grep . || echo "Town Square <noreply@$DOMAIN>")"
        if [[ $smtp_from =~ [^[:space:]@\<]+@[^[:space:]@\>]+\.[^[:space:]@\>]+ ]]; then break; fi
        echo "  an email address, or Name <address>."
      done
      SMTP_SETTINGS+=("SMTP_HOST=$smtp_host" "SMTP_PORT=$smtp_port" "SMTP_TLS=$smtp_tls")
      if [ -n "$smtp_user" ]; then
        SMTP_SETTINGS+=("SMTP_USER=$(env_quote "$smtp_user" || die "put SMTP_USER in .env by hand: it has a single quote")")
        if [ -n "$smtp_password" ]; then
          SMTP_SETTINGS+=("SMTP_PASSWORD=$(env_quote "$smtp_password" || die "put SMTP_PASSWORD in .env by hand: it has a single quote")")
        else
          old_password="$(env_value SMTP_PASSWORD "$ENV_FILE")"
          [ -n "$old_password" ] || die "SMTP_USER needs a password" 2
          SMTP_SETTINGS+=("SMTP_PASSWORD=$old_password")
        fi
      fi
      SMTP_SETTINGS+=("EMAIL_FROM=$(env_quote "$smtp_from" || die "put EMAIL_FROM in .env by hand: it has a single quote")")
    fi
  else
    for key in $SMTP_KEYS; do
      value="$(env_value "$key" "$ENV_FILE")"
      if [ -n "$value" ]; then SMTP_SETTINGS+=("$key=$value"); fi
    done
  fi

  for setting in ${EXTRA[@]+"${EXTRA[@]}"}; do
    [[ $setting =~ $SETTING_RE ]] || die "--set needs KEY=VALUE, got \"$setting\"" 2
  done
fi

# --- Writing .env ----------------------------------------------------------------

# a secret: the one in the old .env if there is one, else a new one
secret() {
  local old
  old="$(env_value "$1" "$ENV_FILE")"
  if [ -n "$old" ]; then printf '%s' "$old"; else random_hex "$2"; fi
}

if [ "$WRITE" = 1 ]; then
  umask 077
  tmp_dir="$(mktemp -d "$(dirname "$ENV_FILE")/.setup.XXXXXX")"
  trap 'rm -rf "$tmp_dir"' EXIT
  settings="$tmp_dir/settings"
  {
    echo "SITE_DOMAIN=$DOMAIN"
    echo "POSTGRES_PASSWORD=$(secret POSTGRES_PASSWORD 24)"
    echo "METRICS_TOKEN=$(secret METRICS_TOKEN 32)"
    if [ -n "$EMAIL" ]; then echo "CADDY_GLOBAL_OPTIONS=email $EMAIL"; fi
    if [ "$VOICE" = yes ]; then
      echo "COMPOSE_PROFILES=voice"
      echo "LIVEKIT_API_KEY=$(secret LIVEKIT_API_KEY 8)"
      echo "LIVEKIT_API_SECRET=$(secret LIVEKIT_API_SECRET 32)"
      echo "LIVEKIT_DOMAIN=$LIVEKIT_DOMAIN"
      echo "TURN_DOMAIN=$TURN_DOMAIN"
    fi
    for setting in ${SMTP_SETTINGS[@]+"${SMTP_SETTINGS[@]}"}; do echo "$setting"; done
    for setting in ${EXTRA[@]+"${EXTRA[@]}"}; do echo "$setting"; done
  } >"$settings"

  # .env.example with each setting in place of its line (commented or not);
  # settings it has no line for go at the end. Values come from a file, so
  # awk doesn't interpret them.
  awk -F= '
    NR == FNR {
      key = $0; sub(/=.*/, "", key)
      value = substr($0, length(key) + 2)
      if (!(key in values)) order[++n] = key
      values[key] = value
      next
    }
    FNR == 1 {
      print "# Written by setup.sh (re-run it to change the answers; it keeps the"
      print "# secrets). Keep this file private."
      print "#"
    }
    {
      line = $0; key = line; sub(/^#/, "", key); sub(/=.*/, "", key)
      if (line ~ /^#?[A-Z][A-Z0-9_]*=/ && (key in values) && !(key in done)) {
        print key "=" values[key]; done[key] = 1; next
      }
      print
    }
    END {
      extra = 0
      for (i = 1; i <= n; i++) {
        if (order[i] in done) continue
        if (!extra++) { print ""; print "# --- Other settings (setup.sh --set) ---" }
        print order[i] "=" values[order[i]]
      }
    }
  ' "$settings" "$TEMPLATE" >"$tmp_dir/env"

  if [ -e "$ENV_FILE" ]; then
    cp -p "$ENV_FILE" "$ENV_FILE.bak"
    chmod 600 "$ENV_FILE.bak"
  fi
  mv "$tmp_dir/env" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  echo "Wrote $ENV_FILE (readable only by you)."
  if [ "$VOICE" = yes ]; then
    echo "The database password, the metrics token and LiveKit's key and secret are in it."
  else
    echo "The database password and the metrics token are in it."
  fi
else
  echo "Kept $ENV_FILE as it is."
  DOMAIN="$OLD_DOMAIN"
  VOICE="$OLD_VOICE"
  LIVEKIT_DOMAIN="$(env_value LIVEKIT_DOMAIN "$ENV_FILE")"
  TURN_DOMAIN="$(env_value TURN_DOMAIN "$ENV_FILE")"
fi

# docker compose, for this stack and this .env
compose() {
  (cd "$SCRIPT_DIR" && docker compose --env-file "$ENV_FILE" "$@")
}

HAVE_DOCKER=0
if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  HAVE_DOCKER=1
  if ! compose config --quiet; then
    die "docker compose doesn't accept $ENV_FILE: see the message above"
  fi
fi

# --- What else is needed -----------------------------------------------------------

is_local() {
  case "$1" in localhost | *.localhost) return 0 ;; *) return 1 ;; esac
}

echo
echo "DNS records (at your DNS provider), each pointing at this machine:"
for name in "$DOMAIN" ${LIVEKIT_DOMAIN:+"$LIVEKIT_DOMAIN"} ${TURN_DOMAIN:+"$TURN_DOMAIN"}; do
  if [ "$VOICE" != yes ] && [ "$name" != "$DOMAIN" ]; then continue; fi
  if is_local "$name"; then
    printf '  %-32s (none needed: it is this machine)\n' "$name"
  else
    printf '  %-32s A     <this machine'"'"'s public IPv4 address>\n' "$name"
    printf '  %-32s AAAA  <its IPv6 address, if it has one>\n' "$name"
  fi
done
echo
echo "Firewall: open these to the internet"
echo "  80/tcp    Let's Encrypt's check, and the redirect to HTTPS"
echo "  443/tcp   the app (HTTPS)$([ "$VOICE" = yes ] && echo ", LiveKit's signalling and TURN over TLS")"
echo "  443/udp   HTTP/3 (optional)"
if [ "$VOICE" = yes ]; then
  echo "  7881/tcp  WebRTC media over TCP"
  echo "  7882/udp  WebRTC media over UDP"
  echo "and keep 7880/tcp and 5349/tcp closed (Caddy reaches LiveKit locally). With ufw:"
  echo "  sudo ufw allow 80,443/tcp && sudo ufw allow 443,7882/udp && sudo ufw allow 7881/tcp"
  subnet="$(env_value DOCKER_SUBNET "$ENV_FILE")"
  echo "  sudo ufw allow from ${subnet:-172.29.53.0/24} to any port 7880,5349 proto tcp"
  echo "LiveKit also wants bigger UDP buffers: see \"Voice and video\" in README.md."
else
  echo "With ufw:"
  echo "  sudo ufw allow 80,443/tcp && sudo ufw allow 443/udp"
fi

# --- Start it --------------------------------------------------------------------

next_steps() {
  echo
  echo "Next, in $SCRIPT_DIR:"
  echo "  docker compose up -d --wait                          # start (add --build to build the image here)"
  echo "  docker compose exec server node index.js --check-config   # check settings and connections"
}

if [ -z "$START" ]; then
  if [ "$INTERACTIVE" = 1 ] && [ "$HAVE_DOCKER" = 1 ]; then
    echo
    if yes_no "Start the stack now (docker compose up -d --wait)?" y; then START=yes; else START=no; fi
  else
    START=no
  fi
fi

if [ "$START" = yes ]; then
  [ "$HAVE_DOCKER" = 1 ] || die "docker compose is not installed: https://docs.docker.com/engine/install/"
  echo
  if ! compose up -d --wait; then
    echo "The stack did not become healthy. Its logs: docker compose logs" >&2
    exit 1
  fi
  echo
  compose exec -T server node index.js --check-config || {
    echo "Fix the errors above in $ENV_FILE, then: docker compose up -d" >&2
    exit 1
  }
  echo
  echo "Open https://$DOMAIN, create an account and host a game."
else
  next_steps
fi
