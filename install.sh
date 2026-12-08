#!/usr/bin/env bash
# OPX Pop — one-line setup for Termux
#
#   (public repo)     curl -fsSL https://raw.githubusercontent.com/OPX-Aminul/opx-pop/main/install.sh | bash
#
#   (private repo)    bash -c 'read -rsp "GitHub token: " T; echo; curl -fsSL \
#       -H "Authorization: Bearer $T" https://raw.githubusercontent.com/OPX-Aminul/opx-pop/main/install.sh \
#       | GITHUB_TOKEN="$T" bash'
#
# What this does:
#   1. Installs the required packages (Java, Android build tools, Node, Python)
#   2. Clones or updates the repository in ~/opx-pop
#   3. Installs the `opx-pop` command — after that, just type `opx-pop`
#
# Rename the command with:  OPXPOP_CMD=myapp bash install.sh

set -u

SLUG="OPX-Aminul/opx-pop"
PUBLIC_URL="https://github.com/${SLUG}.git"
# GITHUB_TOKEN is only needed when the repository is private.
if [ -n "${GITHUB_TOKEN:-}" ]; then
  REPO_URL="https://x-access-token:${GITHUB_TOKEN}@github.com/${SLUG}.git"
else
  REPO_URL="$PUBLIC_URL"
fi
REPO_URL="${OPXPOP_REPO:-$REPO_URL}"
DIR="${OPXPOP_HOME:-$HOME/opx-pop}"
CMD_NAME="${OPXPOP_CMD:-opx-pop}"

c_bold=$'\033[1m'; c_dim=$'\033[2m'; c_grn=$'\033[32m'; c_red=$'\033[31m'; c_off=$'\033[0m'
say()  { printf '%s\n' "$*"; }
ok()   { printf '%s✔%s %s\n' "$c_grn" "$c_off" "$*"; }
warn() { printf '%s!%s %s\n' "$c_red" "$c_off" "$*"; }
step() { printf '\n%s▸ %s%s\n' "$c_bold" "$*" "$c_off"; }

detect_platform() {
  if [ -n "${TERMUX_VERSION:-}" ] || [ -d /data/data/com.termux/files/usr ]; then
    echo termux
  elif [ -f /etc/debian_version ]; then
    echo debian
  elif [ -f /etc/arch-release ]; then
    echo arch
  elif [ "$(uname -s 2>/dev/null)" = "Darwin" ]; then
    echo macos
  else
    echo unknown
  fi
}

PLATFORM="$(detect_platform)"

if [ "$PLATFORM" != "termux" ]; then
  say ""
  say "${c_bold}This installer currently targets Termux${c_off} (detected: $PLATFORM)."
  say "Debian / Ubuntu / Arch Linux support is coming — the same command will work there."
  say ""
  say "For now, run this inside Termux:"
  say "  ${c_dim}curl -fsSL https://raw.githubusercontent.com/OPX-Aminul/opx-pop/main/install.sh | bash${c_off}"
  say ""
  exit 0
fi

say ""
say "${c_bold}OPX Pop — Termux setup${c_off}"
say "${c_dim}Run once. Running it again only updates the checkout.${c_off}"

# ── 1) Packages ─────────────────────────────────────────────────────────────
step "Installing packages (Java, Android build tools, Node, Python)"

if [ "${OPXPOP_SKIP_PKG:-0}" != "1" ]; then
  pkg update -y >/dev/null 2>&1 || true
  # Install one at a time: a single unavailable package would abort the whole batch.
  for p in git curl unzip zip which file jq python nodejs-lts openjdk-21 \
           android-sdk android-tools apksigner d8 zipalign termux-api; do
    if dpkg -s "$p" >/dev/null 2>&1; then
      continue
    fi
    if pkg install -y "$p" >/dev/null 2>&1; then
      ok "$p"
    else
      warn "$p was not installed (install it later with: pkg install $p)"
    fi
  done
else
  say "${c_dim}(OPXPOP_SKIP_PKG=1 — package step skipped)${c_off}"
fi

# ── 2) Repository ───────────────────────────────────────────────────────────
step "Fetching the repository into $DIR"

if [ -d "$DIR/.git" ]; then
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    git -C "$DIR" fetch --depth 1 "$REPO_URL" main >/dev/null 2>&1 \
      && git -C "$DIR" reset --hard FETCH_HEAD >/dev/null 2>&1 \
      && ok "Updated" || warn "Update failed — the existing checkout is kept"
  else
    git -C "$DIR" pull --ff-only >/dev/null 2>&1 && ok "Updated" || warn "Update failed — the existing checkout is kept"
  fi
elif [ -d "$DIR" ] && [ -n "$(ls -A "$DIR" 2>/dev/null)" ]; then
  warn "$DIR already exists but is not a git checkout — continuing with it"
else
  git clone --depth 1 "$REPO_URL" "$DIR" >/dev/null 2>&1 || {
    warn "git clone failed. Check the network or the token, or clone manually:"
    say "  git clone $PUBLIC_URL $DIR"
    exit 1
  }
  # Keep the token out of .git/config.
  git -C "$DIR" remote set-url origin "$PUBLIC_URL" >/dev/null 2>&1 || true
  ok "Cloned"
fi

# ── 3) Command ──────────────────────────────────────────────────────────────
step "Installing the '$CMD_NAME' command"

mkdir -p "$PREFIX/bin"
cp "$DIR/cli/opx-pop" "$PREFIX/bin/$CMD_NAME" || {
  warn "Could not install the command"
  exit 1
}
chmod 755 "$PREFIX/bin/$CMD_NAME"
ok "$CMD_NAME → $PREFIX/bin/$CMD_NAME"

# Persist the Android environment for new sessions.
MARK="# >>> opx-pop termux env >>>"
if ! grep -qF "$MARK" "$HOME/.bashrc" 2>/dev/null; then
  {
    echo ""
    echo "$MARK"
    echo 'export ANDROID_HOME="${ANDROID_HOME:-$PREFIX/opt/android-sdk}"'
    echo 'export ANDROID_SDK_ROOT="$ANDROID_HOME"'
    echo 'if [ -d "$PREFIX/lib/jvm" ]; then'
    echo '  JH=$(ls -d "$PREFIX"/lib/jvm/java-*openjdk* 2>/dev/null | head -1)'
    echo '  [ -n "$JH" ] && export JAVA_HOME="$JH"'
    echo 'fi'
    echo 'BT=$(ls -d "$ANDROID_HOME"/build-tools/* 2>/dev/null | sort -V | tail -1)'
    echo '[ -n "$BT" ] && export PATH="$BT:$ANDROID_HOME/platform-tools:$PATH"'
    echo "# <<< opx-pop termux env <<<"
  } >> "$HOME/.bashrc"
  ok "Android environment added to ~/.bashrc"
fi

say ""
say "${c_grn}${c_bold}Setup complete ✅${c_off}"
say ""
say "Now run:  ${c_bold}$CMD_NAME${c_off}"
say "${c_dim}The menu offers two options: run the console, or build the APK.${c_off}"
say ""
