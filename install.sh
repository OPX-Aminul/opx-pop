#!/usr/bin/env bash
# ঘর ক্যামেরা — এক লাইনে সেটআপ (Termux)
#
#   (প্রাইভেট রিপো)  bash -c 'read -rsp "GitHub টোকেন: " T; echo; curl -fsSL \
#     -H "Authorization: Bearer $T" https://raw.githubusercontent.com/OPX-Aminul/ghorcam/main/install.sh \
#     | GITHUB_TOKEN="$T" bash'
#
#   (পাবলিক রিপো)   curl -fsSL https://raw.githubusercontent.com/OPX-Aminul/ghorcam/main/install.sh | bash
#
# এই স্ক্রিপ্ট যা করে:
#   ১. দরকারি প্যাকেজ ইনস্টল করে (Java, Android build tools, Node, Python)
#   ২. রিপো ~/ghorcam-এ নামায়/আপডেট করে
#   ৩. `ghorcam` কমান্ড বসায় — এরপর শুধু `ghorcam` লিখলেই মেনু
#
# নাম বদলাতে চাইলে:  GHORCAM_CMD=mycam bash install.sh

set -u

SLUG="OPX-Aminul/ghorcam"
PUBLIC_URL="https://github.com/${SLUG}.git"
# প্রাইভেট রিপো হলে GITHUB_TOKEN দিলেই ক্লোন/আপডেট হবে
if [ -n "${GITHUB_TOKEN:-}" ]; then
  REPO_URL="https://x-access-token:${GITHUB_TOKEN}@github.com/${SLUG}.git"
else
  REPO_URL="$PUBLIC_URL"
fi
REPO_URL="${GHORCAM_REPO:-$REPO_URL}"
DIR="${GHORCAM_HOME:-$HOME/ghorcam}"
CMD_NAME="${GHORCAM_CMD:-ghorcam}"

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
  say "${c_bold}এই ইনস্টলার এখন Termux-এর জন্য${c_off} (আপনার সিস্টেম: $PLATFORM)।"
  say "Debian / Ubuntu / Arch Linux সাপোর্ট পরে যোগ হবে — তখন একই কমান্ডেই কাজ করবে।"
  say ""
  say "আপাতত Termux-এ চালান:"
  say "  ${c_dim}curl -fsSL https://raw.githubusercontent.com/OPX-Aminul/ghorcam/main/install.sh | bash${c_off}"
  say ""
  exit 0
fi

say ""
say "${c_bold}ঘর ক্যামেরা — Termux সেটআপ${c_off}"
say "${c_dim}একবার চালালেই হবে। আবার চালালে শুধু আপডেট হবে।${c_off}"

# ── ১) প্যাকেজ ────────────────────────────────────────────────────────────
step "প্যাকেজ ইনস্টল (Java, Android build tools, Node, Python)"

if [ "${GHORCAM_SKIP_PKG:-0}" != "1" ]; then
  pkg update -y >/dev/null 2>&1 || true
  # একসাথে সব দিলে একটা না পেলে সব আটকে যায় — তাই এক-এক করে
  for p in git curl unzip zip which file jq python nodejs-lts openjdk-21 \
           android-sdk android-tools apksigner d8 zipalign termux-api; do
    if dpkg -s "$p" >/dev/null 2>&1; then
      continue
    fi
    if pkg install -y "$p" >/dev/null 2>&1; then
      ok "$p"
    else
      warn "$p ইনস্টল হয়নি (পরে দরকার হলে: pkg install $p)"
    fi
  done
else
  say "${c_dim}(GHORCAM_SKIP_PKG=1 — প্যাকেজ বাদ)${c_off}"
fi

# ── ২) রিপো ───────────────────────────────────────────────────────────────
step "রিপো নামানো হচ্ছে → $DIR"

if [ -d "$DIR/.git" ]; then
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    git -C "$DIR" fetch --depth 1 "$REPO_URL" main >/dev/null 2>&1 \
      && git -C "$DIR" reset --hard FETCH_HEAD >/dev/null 2>&1 \
      && ok "আপডেট হয়েছে" || warn "আপডেট হয়নি — পুরোনো ভার্সনই চলবে"
  else
    git -C "$DIR" pull --ff-only >/dev/null 2>&1 && ok "আপডেট হয়েছে" || warn "আপডেট হয়নি — পুরোনো ভার্সনই চলবে"
  fi
elif [ -d "$DIR" ] && [ -n "$(ls -A "$DIR" 2>/dev/null)" ]; then
  warn "$DIR আগেই আছে কিন্তু git রিপো নয় — ওটা রেখেই এগোচ্ছি"
else
  git clone --depth 1 "$REPO_URL" "$DIR" >/dev/null 2>&1 || {
    warn "git clone ব্যর্থ। ইন্টারনেট/টোকেন দেখুন, অথবা নিজে ক্লোন করে আবার চালান:"
    say "  git clone $PUBLIC_URL $DIR"
    exit 1
  }
  # টোকেন যেন .git/config-এ জমে না থাকে
  git -C "$DIR" remote set-url origin "$PUBLIC_URL" >/dev/null 2>&1 || true
  ok "নেমেছে"
fi

# ── ৩) কমান্ড বসানো ──────────────────────────────────────────────────────
step "‘$CMD_NAME’ কমান্ড বসানো হচ্ছে"

mkdir -p "$PREFIX/bin"
cp "$DIR/cli/ghorcam" "$PREFIX/bin/$CMD_NAME" || {
  warn "কমান্ড কপি হয়নি"
  exit 1
}
chmod 755 "$PREFIX/bin/$CMD_NAME"
ok "$CMD_NAME → $PREFIX/bin/$CMD_NAME"

# Android बिल्डের জন্য দরকারি env একবার লিখে রাখি (নতুন সেশনেও থাকবে)
MARK="# >>> ghorcam termux env >>>"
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
    echo "# <<< ghorcam termux env <<<"
  } >> "$HOME/.bashrc"
  ok "~/.bashrc-এ Android env যোগ হয়েছে"
fi

say ""
say "${c_grn}${c_bold}সেটআপ শেষ ✅${c_off}"
say ""
say "এখন শুধু লিখুন:  ${c_bold}$CMD_NAME${c_off}"
say "${c_dim}মেনুতে দুটো অপশন আসবে — সার্ভার চালানো, আর অ্যাপ (APK) বিল্ড।${c_off}"
say ""
