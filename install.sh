#!/usr/bin/env bash
# Installs Zane to ~/.zane, then hands over to `zane setup`.
# Usage: curl -fsSL https://raw.githubusercontent.com/z-siddiqi/zane/main/install.sh | bash
# ZANE_VERSION picks a release tag (default: the latest).

set -euo pipefail

# Everything runs from main, so a partly downloaded script does nothing.
main() {
  local home="${ZANE_HOME:-$HOME/.zane}"
  local repo="${ZANE_REPO:-https://github.com/z-siddiqi/zane.git}"

  [[ "$(uname -s)" == "Darwin" ]] || fail "Zane runs on macOS only."
  command -v git >/dev/null || {
    xcode-select --install 2>/dev/null || true
    fail "Zane needs git. Finish installing the Xcode Command Line Tools, then run this again."
  }
  if ! command -v bun >/dev/null; then
    say "Installing Bun..."
    curl -fsSL https://bun.sh/install | bash
    export PATH="${BUN_INSTALL:-$HOME/.bun}/bin:$PATH"
  fi

  local tag="${ZANE_VERSION:-}"
  if [[ -z "$tag" ]]; then
    tag=$(git ls-remote --tags --refs --sort=-v:refname "$repo" 'v*' | head -1 | sed 's#.*refs/tags/##')
    [[ -n "$tag" ]] || fail "Couldn't find a Zane release at $repo."
  fi

  say "Installing Zane $tag to $home..."
  if [[ ! -d "$home/.git" ]]; then
    [[ ! -e "$home" ]] || fail "$home exists but isn't a Zane install. Move it, then run this again."
    git init --quiet "$home"
    git -C "$home" remote add origin "$repo"
  fi
  git -C "$home" fetch --quiet --depth 1 --force origin tag "$tag"
  git -C "$home" checkout --quiet --force --detach "$tag"
  git -C "$home" clean -fdq
  (cd "$home/services/anchor" && bun install --silent)

  # zsh is the macOS default, so make sure .zshrc exists.
  touch "$HOME/.zshrc"
  for rc in "$HOME/.zshrc" "$HOME/.bashrc"; do
    if [[ -f "$rc" ]] && ! grep -q 'zane/bin' "$rc"; then
      printf '\n# Zane\nexport PATH="%s/bin:$PATH"\n' "$home" >> "$rc"
    fi
  done

  say "Zane $tag installed. Open a new terminal to use the zane command."
  # Already set up: redeploy Orbit if self-hosted, and restart Anchor.
  [[ -f "$home/.env" ]] && exec "$home/bin/zane" update
  # Piped from curl, stdin is the script, so setup reads from the terminal.
  if (exec < /dev/tty) 2>/dev/null; then
    exec "$home/bin/zane" setup < /dev/tty
  else
    say "Run 'zane setup' to finish."
  fi
}

say() { printf '\033[1m%s\033[0m\n' "$1"; }
fail() { printf '\033[31mError: %s\033[0m\n' "$1" >&2; exit 1; }

main "$@"
