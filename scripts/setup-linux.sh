#!/usr/bin/env bash
# Quick setup for this Tabby fork on Linux.
#
#   scripts/setup-linux.sh download   install the prebuilt package from GitHub (fastest, no build)
#   scripts/setup-linux.sh install    build from this checkout and install it
#   scripts/setup-linux.sh build      build packages into dist/ without installing
#   scripts/setup-linux.sh dev        build and run from source (for development)
#   scripts/setup-linux.sh uninstall  remove an installed build
#
# Options:
#   --format deb|rpm|pacman|appimage   package format (default: picked from your distro)
#   --skip-deps                        do not install system packages
#   --no-ssh-handler                   do not make Tabby open ssh:// links
#   --repo owner/name                  GitHub repo to download from (default: this fork)
#   -y, --yes                          do not ask for confirmation
#
# Without a checkout:
#   curl -fsSL https://raw.githubusercontent.com/gbao261205/tabby/claude/send-delay/scripts/setup-linux.sh | bash -s download

set -euo pipefail

DEFAULT_REPO="gbao261205/tabby"
RELEASE_TAG="linux-latest"
NODE_MAJOR=22

COMMAND=""
FORMAT=""
SKIP_DEPS=0
SSH_HANDLER=1
ASSUME_YES=0
REPO="${TABBY_REPO:-}"

say ()  { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn () { printf '\033[1;33mwarning:\033[0m %s\n' "$*" >&2; }
die ()  { printf '\033[1;31merror:\033[0m %s\n' "$*" >&2; exit 1; }

usage () {
    sed -n '2,18p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//' || true
    exit "${1:-0}"
}

while [ $# -gt 0 ]; do
    case "$1" in
        download|install|build|dev|uninstall) COMMAND="$1" ;;
        --format) FORMAT="${2:-}"; shift ;;
        --format=*) FORMAT="${1#*=}" ;;
        --skip-deps) SKIP_DEPS=1 ;;
        --no-ssh-handler) SSH_HANDLER=0 ;;
        --repo) REPO="${2:-}"; shift ;;
        --repo=*) REPO="${1#*=}" ;;
        -y|--yes) ASSUME_YES=1 ;;
        -h|--help) usage 0 ;;
        *) warn "unknown argument: $1"; usage 1 ;;
    esac
    shift
done

[ "$(uname -s)" = "Linux" ] || die "this script is for Linux"

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
    command -v sudo >/dev/null || die "sudo is required to install packages"
    SUDO="sudo"
fi

# ---------------------------------------------------------------- distro

PM=""
for candidate in apt-get dnf zypper pacman; do
    if command -v "$candidate" >/dev/null; then PM="$candidate"; break; fi
done

default_format () {
    case "$PM" in
        apt-get) echo deb ;;
        dnf|zypper) echo rpm ;;
        pacman) echo pacman ;;
        *) echo appimage ;;
    esac
}

ARCH_RAW="$(uname -m)"
case "$ARCH_RAW" in
    x86_64|amd64) ARCH="x64" ;;
    aarch64|arm64) ARCH="arm64" ;;
    armv7l) ARCH="armv7l" ;;
    *) die "unsupported CPU architecture: $ARCH_RAW" ;;
esac

[ -n "$FORMAT" ] || FORMAT="$(default_format)"
case "$FORMAT" in
    deb|rpm|pacman|appimage) ;;
    *) die "unknown format '$FORMAT' (use deb, rpm, pacman or appimage)" ;;
esac

# ---------------------------------------------------------------- repo

REPO_DIR=""
if git rev-parse --show-toplevel >/dev/null 2>&1; then
    top="$(git rev-parse --show-toplevel)"
    [ -f "$top/scripts/build-linux.mjs" ] && REPO_DIR="$top"
fi
if [ -z "$REPO_DIR" ] && [ -f "$(dirname "$0")/build-linux.mjs" ]; then
    REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
fi

if [ -z "$REPO" ]; then
    REPO="$DEFAULT_REPO"
    if [ -n "$REPO_DIR" ]; then
        url="$(git -C "$REPO_DIR" remote get-url origin 2>/dev/null || true)"
        case "$url" in
            *github.com[:/]*/*)
                parsed="${url#*github.com[:/]}"
                parsed="${parsed%/}"
                parsed="${parsed%.git}"
                REPO="$parsed" ;;
        esac
    fi
fi

if [ -z "$COMMAND" ]; then
    if [ -n "$REPO_DIR" ]; then COMMAND="install"; else COMMAND="download"; fi
fi

confirm () {
    [ "$ASSUME_YES" -eq 1 ] && return 0
    [ -t 0 ] || return 0
    read -r -p "$1 [Y/n] " answer
    case "$answer" in [nN]*) exit 1 ;; esac
}

# ---------------------------------------------------------------- system packages

pkg_available () {
    case "$PM" in
        apt-get) apt-cache show "$1" >/dev/null 2>&1 ;;
        dnf) dnf -q list --available "$1" >/dev/null 2>&1 || rpm -q "$1" >/dev/null 2>&1 ;;
        zypper) zypper -q info "$1" 2>/dev/null | grep -q '^Name' ;;
        pacman) pacman -Si "$1" >/dev/null 2>&1 || pacman -Qi "$1" >/dev/null 2>&1 ;;
    esac
}

# Install what exists from a list of alternatives ("a|b" means "a, or b if a does not exist")
install_packages () {
    local wanted=() pkg alt found
    for pkg in "$@"; do
        found=""
        IFS='|' read -r -a alts <<< "$pkg"
        for alt in "${alts[@]}"; do
            if pkg_available "$alt"; then found="$alt"; break; fi
        done
        if [ -n "$found" ]; then wanted+=("$found"); else warn "package not found, skipping: $pkg"; fi
    done
    [ ${#wanted[@]} -gt 0 ] || return 0
    say "Installing system packages: ${wanted[*]}"
    case "$PM" in
        apt-get) $SUDO apt-get install -y --no-install-recommends "${wanted[@]}" ;;
        dnf) $SUDO dnf install -y "${wanted[@]}" ;;
        zypper) $SUDO zypper --non-interactive install "${wanted[@]}" ;;
        pacman) $SUDO pacman -S --needed --noconfirm "${wanted[@]}" ;;
    esac
}

refresh_package_index () {
    case "$PM" in
        apt-get) $SUDO apt-get update -qq ;;
        pacman) $SUDO pacman -Sy --noconfirm >/dev/null ;;
        *) ;;
    esac
}

install_build_deps () {
    [ "$SKIP_DEPS" -eq 1 ] && return 0
    [ -n "$PM" ] || { warn "unknown package manager, install build tools yourself (see HACKING.md)"; return 0; }
    refresh_package_index
    case "$PM" in
        apt-get) install_packages git curl ca-certificates build-essential python3 pkg-config cmake \
            libfontconfig1-dev libsecret-1-dev libarchive-tools \
            libnss3 libatk1.0-0t64\|libatk1.0-0 libatk-bridge2.0-0t64\|libatk-bridge2.0-0 \
            libgdk-pixbuf-2.0-0\|libgdk-pixbuf2.0-0 libgtk-3-0t64\|libgtk-3-0 libgbm1 libasound2t64\|libasound2 \
            libxss1 libxtst6 ;;
        dnf) install_packages git curl gcc-c++ make python3 pkgconf-pkg-config cmake \
            fontconfig-devel libsecret-devel bsdtar nss atk at-spi2-atk gtk3 mesa-libgbm alsa-lib rpm-build ;;
        zypper) install_packages git curl gcc-c++ make python3 pkg-config cmake \
            fontconfig-devel libsecret-devel bsdtar mozilla-nss gtk3 libgbm1 alsa rpm-build ;;
        pacman) install_packages git curl base-devel python pkgconf cmake \
            fontconfig libsecret libarchive nss atk at-spi2-atk gtk3 mesa alsa-lib ;;
    esac
    if [ "$FORMAT" = "appimage" ]; then install_appimage_deps; fi
}

install_runtime_deps () {
    [ "$SKIP_DEPS" -eq 1 ] && return 0
    [ -n "$PM" ] || return 0
    refresh_package_index
    case "$FORMAT" in
        appimage) install_appimage_deps ;;
        *) install_packages curl ca-certificates ;;
    esac
}

install_appimage_deps () {
    case "$PM" in
        apt-get) install_packages libfuse2t64\|libfuse2 ;;
        dnf) install_packages fuse-libs ;;
        zypper) install_packages libfuse2 ;;
        pacman) install_packages fuse2 ;;
    esac
}

# ---------------------------------------------------------------- node and yarn

ensure_node () {
    local major=""
    if command -v node >/dev/null; then major="$(node -p 'process.versions.node.split(".")[0]')"; fi
    if [ "$major" != "$NODE_MAJOR" ]; then
        export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
        if [ ! -s "$NVM_DIR/nvm.sh" ]; then
            say "Installing nvm (Node version manager) into $NVM_DIR"
            curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | PROFILE=/dev/null bash
        fi
        say "Installing Node.js $NODE_MAJOR (found: ${major:-none})"
        set +u
        # shellcheck disable=SC1091
        . "$NVM_DIR/nvm.sh"
        nvm install "$NODE_MAJOR" >/dev/null
        nvm use "$NODE_MAJOR" >/dev/null
        set -u
    fi
    say "Node.js $(node -v)"
    if ! command -v yarn >/dev/null; then
        say "Installing yarn"
        if [ -w "$(npm prefix -g)" ]; then npm install -g yarn@1; else $SUDO npm install -g yarn@1; fi
    fi
    say "yarn $(yarn -v)"
}

# ---------------------------------------------------------------- build

build_sources () {
    cd "$REPO_DIR"
    say "Installing JavaScript dependencies (first run takes a while)"
    yarn install --network-timeout 1000000
    say "Building Tabby"
    yarn run build
}

# The version comes from the original Tabby's tags (git describe). A fork's clone
# usually lacks them, which would make every build 1.0.0-custom, so fetch them.
# REV (the commit count) makes each new commit a higher version than the last.
ensure_version () {
    if ! git -C "$REPO_DIR" describe --tags --match 'v[0-9]*' >/dev/null 2>&1; then
        say "Fetching version tags from the original Tabby repository"
        git -C "$REPO_DIR" fetch --quiet --no-tags https://github.com/Eugeny/tabby '+refs/tags/v*:refs/tags/v*' \
            || warn "could not fetch version tags; the package will be version 1.0.0-custom"
    fi
    REV="${REV:-$(git -C "$REPO_DIR" rev-list --count HEAD 2>/dev/null || echo 0)}"
    export REV
}

build_packages () {
    ensure_version
    build_sources
    say "Preparing built-in plugins"
    node scripts/prepackage-plugins.mjs
    local targets="$FORMAT"
    say "Building $targets package"
    rm -rf dist
    ARCH="$ARCH" TABBY_LINUX_TARGETS="$targets" USE_HARD_LINKS=false node scripts/build-linux.mjs
}

find_package () {
    local pattern
    case "$FORMAT" in
        deb) pattern='*.deb' ;;
        rpm) pattern='*.rpm' ;;
        pacman) pattern='*.pacman' ;;
        appimage) pattern='*.AppImage' ;;
    esac
    find "$1" -maxdepth 1 -name "$pattern" -print -quit
}

# ---------------------------------------------------------------- install

APPIMAGE_PATH="$HOME/.local/bin/tabby.AppImage"
DESKTOP_PATH="$HOME/.local/share/applications/tabby.desktop"

install_package_file () {
    local file="$1"
    [ -f "$file" ] || die "package not found: $file"
    say "Installing $(basename "$file")"
    case "$FORMAT" in
        # Also when the installed Tabby has the same or a higher version
        # (e.g. the official one, or an earlier build of this one)
        deb) $SUDO apt-get install -y --reinstall --allow-downgrades "$(realpath "$file")" ;;
        rpm)
            if [ "$PM" = "zypper" ]; then
                $SUDO zypper --non-interactive --no-gpg-checks install --oldpackage --force "$(realpath "$file")"
            elif rpm -q tabby-terminal >/dev/null 2>&1; then
                # reinstall: same version; downgrade: older; install: newer
                $SUDO dnf reinstall -y "$(realpath "$file")" 2>/dev/null \
                    || $SUDO dnf downgrade -y "$(realpath "$file")" 2>/dev/null \
                    || $SUDO dnf install -y "$(realpath "$file")"
            else
                $SUDO dnf install -y "$(realpath "$file")"
            fi ;;
        pacman) $SUDO pacman -U --noconfirm "$(realpath "$file")" ;;
        appimage)
            mkdir -p "$(dirname "$APPIMAGE_PATH")" "$(dirname "$DESKTOP_PATH")"
            install -m 755 "$file" "$APPIMAGE_PATH"
            cat > "$DESKTOP_PATH" <<EOF
[Desktop Entry]
Name=Tabby
Comment=Terminal emulator (custom build)
Exec=$APPIMAGE_PATH --no-sandbox %U
Icon=utilities-terminal
Terminal=false
Type=Application
Categories=Utility;TerminalEmulator;System;
StartupWMClass=tabby
MimeType=x-scheme-handler/tabby;x-scheme-handler/ssh;
EOF
            command -v update-desktop-database >/dev/null && update-desktop-database "$(dirname "$DESKTOP_PATH")" || true
            case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) warn "$HOME/.local/bin is not in PATH; start Tabby from the app menu or run $APPIMAGE_PATH" ;; esac
            ;;
    esac
    register_ssh_handler
    say "Done. Start Tabby from your app menu or run: $( [ "$FORMAT" = appimage ] && echo "$APPIMAGE_PATH" || echo tabby )"
}

# Make ssh:// links (e.g. "Start SSH Session" in a PAM web portal) open in Tabby.
# Per user, no root needed; can be turned off in Tabby: Settings > Application.
register_ssh_handler () {
    [ "$SSH_HANDLER" -eq 1 ] || return 0
    if ! command -v xdg-mime >/dev/null; then
        warn "xdg-mime not found, cannot make Tabby open ssh:// links"
        return 0
    fi
    if [ "$(id -u)" -eq 0 ] && [ -n "${SUDO_USER:-}" ]; then
        warn "running as root: run 'xdg-mime default tabby.desktop x-scheme-handler/ssh' as your own user to open ssh:// links in Tabby"
        return 0
    fi
    command -v update-desktop-database >/dev/null && update-desktop-database "$HOME/.local/share/applications" 2>/dev/null || true
    if xdg-mime default tabby.desktop x-scheme-handler/ssh; then
        say "ssh:// links now open in Tabby (turn off in Settings > Application, or use --no-ssh-handler)"
    else
        warn "could not register Tabby for ssh:// links"
    fi
}

asset_name () {
    case "$FORMAT" in
        deb) echo "tabby-linux-$ARCH.deb" ;;
        rpm) echo "tabby-linux-$ARCH.rpm" ;;
        pacman) echo "tabby-linux-$ARCH.pacman" ;;
        appimage) echo "tabby-linux-$ARCH.AppImage" ;;
    esac
}

cmd_download () {
    command -v curl >/dev/null || { [ -n "$PM" ] && install_packages curl; }
    local asset url
    asset="$(asset_name)"
    url="https://github.com/$REPO/releases/download/$RELEASE_TAG/$asset"
    say "Downloading $url"
    DOWNLOAD_DIR="$(mktemp -d)"
    trap 'rm -rf "$DOWNLOAD_DIR"' EXIT
    if ! curl -fL --progress-bar -o "$DOWNLOAD_DIR/$asset" "$url"; then
        die "download failed. Check that the 'Linux build (custom)' workflow has run on github.com/$REPO (Actions tab), or build locally with: scripts/setup-linux.sh install"
    fi
    install_runtime_deps
    install_package_file "$DOWNLOAD_DIR/$asset"
}

cmd_uninstall () {
    say "Removing Tabby"
    case "$FORMAT" in
        deb) $SUDO apt-get remove -y tabby-terminal ;;
        rpm) if [ "$PM" = "zypper" ]; then $SUDO zypper --non-interactive remove tabby-terminal; else $SUDO dnf remove -y tabby-terminal; fi ;;
        pacman) $SUDO pacman -R --noconfirm tabby-terminal ;;
        appimage) rm -f "$APPIMAGE_PATH" "$DESKTOP_PATH" ;;
    esac
    say "Your settings are kept in ~/.config/tabby"
}

require_checkout () {
    [ -n "$REPO_DIR" ] || die "'$COMMAND' needs a checkout of the repository. Clone it first:
  git clone -b claude/send-delay https://github.com/$REPO
  cd tabby && scripts/setup-linux.sh $COMMAND"
}

# ---------------------------------------------------------------- main

say "Command: $COMMAND, format: $FORMAT, arch: $ARCH, package manager: ${PM:-unknown}"

case "$COMMAND" in
    download)
        cmd_download ;;
    install)
        require_checkout
        confirm "Build Tabby from $REPO_DIR and install it as a $FORMAT package?"
        install_build_deps
        ensure_node
        build_packages
        install_package_file "$(find_package "$REPO_DIR/dist")" ;;
    build)
        require_checkout
        install_build_deps
        ensure_node
        build_packages
        say "Package: $(find_package "$REPO_DIR/dist")" ;;
    dev)
        require_checkout
        install_build_deps
        ensure_node
        build_sources
        say "Starting Tabby from source"
        cd "$REPO_DIR" && exec yarn start ;;
    uninstall)
        cmd_uninstall ;;
esac
