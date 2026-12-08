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
# --run (or "curl … | bash -s -- --run") opens the menu as soon as setup ends.
RUN_NOW=0
for a in "$@"; do [ "$a" = "--run" ] && RUN_NOW=1; done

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

# ── 0) Root guard ───────────────────────────────────────────────────────────
# Termux refuses apt/pkg under root: it would break ownership and SELinux
# labels on /data. Running here as root also explains silent install failures.
if [ "$(id -u 2>/dev/null)" = "0" ]; then
  say ""
  warn "You are root inside Termux — stop here."
  say "  Termux blocks apt/pkg under root (it breaks file ownership and SELinux"
  say "  labels on /data), so package installs fail and the build will not work."
  say ""
  say "  Leave the root shell and run the same command as the normal Termux user:"
  say "    ${c_dim}exit${c_off}          # leave su"
  say "    ${c_dim}curl -fsSL https://raw.githubusercontent.com/OPX-Aminul/opx-pop/main/install.sh | bash${c_off}"
  say ""
  exit 1
fi

# ── 1) Packages ─────────────────────────────────────────────────────────────
step "Installing packages (Java, Android tools, Node, Python)"

install_one() { # $1 = package → 0 if present afterwards
  local p="$1" out why
  dpkg -s "$p" >/dev/null 2>&1 && return 0
  out=$(pkg install -y "$p" 2>&1)
  if [ $? -eq 0 ]; then
    ok "$p"
    return 0
  fi
  why=$(printf '%s\n' "$out" | grep -E '^E:|Unable to locate|Could not resolve|No space left|is not available|is not going to be installed' | tail -1 | cut -c1-120)
  warn "$p — not installed${why:+  ($why)}" >&2
  return 1
}

MISSING=""
if [ "${OPXPOP_SKIP_PKG:-0}" != "1" ]; then
  step_out=$(pkg update -y 2>&1)
  if [ $? -ne 0 ]; then
    warn "Repository sync failed — try: termux-change-repo, then pkg update" >&2
    printf '%s\n' "$step_out" | grep -E '^E:|Unable to locate|Could not resolve' | tail -2
  fi
  # One package at a time: a single unavailable name would abort a batch.
  for p in git curl unzip zip which file jq python nodejs-lts termux-api \
           android-tools aapt aapt2 apksigner d8; do
    install_one "$p" || MISSING="$MISSING $p"
  done
  # AGP 8.x accepts JDK 17 or newer, so fall back rather than fail.
  if ! install_one openjdk-21; then
    if install_one openjdk-17; then
      say "${c_dim}  (using JDK 17 instead of 21 — fine for the build)${c_off}"
    else
      MISSING="$MISSING openjdk-21"
    fi
  fi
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
    echo 'for d in "$PREFIX/opt/android-sdk" "$HOME/android-sdk"; do'
    echo '  [ -d "$d" ] && export ANDROID_HOME="$d" && break'
    echo 'done'
    echo 'export ANDROID_SDK_ROOT="${ANDROID_HOME:-$PREFIX/opt/android-sdk}"'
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

# ── 4) Optional on-device build ─────────────────────────────────────────────
SDK_DIR=""
for d in "${ANDROID_HOME:-}" "$PREFIX/opt/android-sdk" "$HOME/android-sdk"; do
  [ -n "$d" ] && [ -d "$d" ] && SDK_DIR="$d" && break
done

if [ -n "$MISSING" ]; then
  say ""
  warn "Some packages are still missing:${MISSING}"
  say "  Retry with:  ${c_dim}pkg install$MISSING${c_off}"
  say "  If openjdk-21 is not on your mirror, install ${c_dim}openjdk-17${c_off} instead."
  say "  The console still works without them."
fi

say ""
say "${c_grn}${c_bold}Setup complete ✅${c_off}"
say ""
say "Now run:  ${c_bold}$CMD_NAME${c_off}"
say "${c_dim}The menu offers two options: run the console, or build the APK.${c_off}"

if [ -z "$SDK_DIR" ]; then
  say ""
  say "${c_bold}About the on-device APK build${c_off}"
  say "  No Android SDK is set up yet — that is fine for the console, which needs none."
  say "  For the APK, ${c_dim}$CMD_NAME${c_off} → 2 builds one automatically in ~/android-sdk:"
  say "    • platform android-34 (~61 MB, downloaded once from Google)"
  say "    • build-tools made from Termux's own aapt2 / zipalign / apksigner / d8"
  say "  ${c_dim}(pkg install aapt2 aapt apksigner d8 if those are still missing)${c_off}"
fi
say ""

if [ "$RUN_NOW" = "1" ] && [ -x "$PREFIX/bin/$CMD_NAME" ]; then
  say "${c_dim}Opening $CMD_NAME…${c_off}"
  # The script itself came in on stdin, so take the keyboard from the terminal.
  if [ -r /dev/tty ]; then exec "$PREFIX/bin/$CMD_NAME" < /dev/tty; fi
  exec "$PREFIX/bin/$CMD_NAME"
fi
