#!/usr/bin/env bash
set -euo pipefail

REPO="${WIKI_MEM_REPO:-Triple3h/wiki-mem}"
VERSION="${WIKI_MEM_VERSION:-latest}"
TARGET="${WIKI_MEM_TARGET:-all}"
LOCAL_BINARY=""

usage() {
  cat <<'EOF'
Usage: install.sh [options]

Options:
  --repo <owner/repo>     GitHub repository (default: Triple3h/wiki-mem)
  --version <tag|latest>  Release tag to install (default: latest)
  --target <targets>      Comma-separated harness targets (default: all)
                          Choices: all, antigravity, qoder, codex, codebuddy, workbuddy
  --local <path>          Install from an already downloaded binary
  -h, --help              Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo)
      REPO="$2"
      shift 2
      ;;
    --version)
      VERSION="$2"
      shift 2
      ;;
    --target)
      TARGET="$2"
      shift 2
      ;;
    --local)
      LOCAL_BINARY="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

OS="$(uname -s | tr '[:upper:]' '[:lower:]')"
ARCH="$(uname -m)"

case "${OS}:${ARCH}" in
  darwin:arm64|darwin:aarch64)
    ASSET="wiki-mem-darwin-arm64"
    ;;
  darwin:x86_64)
    ASSET="wiki-mem-darwin-x64"
    ;;
  linux:x86_64|linux:amd64)
    ASSET="wiki-mem-linux-x64"
    ;;
  *)
    echo "Unsupported platform: ${OS}/${ARCH}" >&2
    exit 1
    ;;
esac

WIKI_DIR="${WIKI_MEM_DIR:-$HOME/.wiki-mem}"
BIN_DIR="${WIKI_DIR}/bin"
DEST_BIN="${BIN_DIR}/wiki-mem"
mkdir -p "$BIN_DIR"

TMP_BIN="$(mktemp "${TMPDIR:-/tmp}/wiki-mem-download.XXXXXX")"
cleanup() {
  rm -f "$TMP_BIN"
}
trap cleanup EXIT

download_asset() {
  local token="${GITHUB_TOKEN:-${GH_TOKEN:-}}"
  if [[ -n "$token" ]]; then
    local api_url
    if [[ "$VERSION" == "latest" ]]; then
      api_url="https://api.github.com/repos/${REPO}/releases/latest"
    else
      api_url="https://api.github.com/repos/${REPO}/releases/tags/${VERSION}"
    fi
    echo "Fetching release metadata from ${REPO} (${VERSION})..."
    local asset_url
    asset_url="$(
      curl -fsSL \
        -H "Authorization: Bearer ${token}" \
        -H "Accept: application/vnd.github+json" \
        "$api_url" \
        | node -e '
            const data = JSON.parse(require("fs").readFileSync(0, "utf8"));
            const hit = (data.assets || []).find((a) => a.name === process.argv[1]);
            if (!hit) process.exit(1);
            console.log(hit.url);
          ' "$ASSET"
    )"
    echo "Downloading ${ASSET}..."
    curl -fsSL \
      -H "Authorization: Bearer ${token}" \
      -H "Accept: application/octet-stream" \
      -o "$TMP_BIN" \
      "$asset_url"
    return 0
  fi

  local direct_url
  if [[ "$VERSION" == "latest" ]]; then
    direct_url="https://github.com/${REPO}/releases/latest/download/${ASSET}"
  else
    direct_url="https://github.com/${REPO}/releases/download/${VERSION}/${ASSET}"
  fi

  echo "Downloading ${direct_url}..."
  if curl -fsSL -o "$TMP_BIN" "$direct_url"; then
    return 0
  fi

  if command -v gh >/dev/null 2>&1; then
    echo "Direct download failed; retrying via 'gh release download'..."
    if [[ "$VERSION" == "latest" ]]; then
      gh release download --repo "$REPO" --pattern "$ASSET" --output "$TMP_BIN" --clobber
    else
      gh release download "$VERSION" --repo "$REPO" --pattern "$ASSET" --output "$TMP_BIN" --clobber
    fi
    return 0
  fi

  echo "Failed to download ${ASSET} from ${REPO} (${VERSION})." >&2
  echo "If the repo is private, run 'gh auth login', set GITHUB_TOKEN, or pass --local <binary>." >&2
  exit 1
}

if [[ -n "$LOCAL_BINARY" ]]; then
  echo "Installing from local binary: ${LOCAL_BINARY}"
  cp "$LOCAL_BINARY" "$DEST_BIN"
else
  download_asset
  mv "$TMP_BIN" "$DEST_BIN"
fi

chmod +x "$DEST_BIN"

# Clear macOS quarantine attribute if present (best-effort)
if [[ "$OS" == "darwin" ]] && command -v xattr >/dev/null 2>&1; then
  xattr -d com.apple.quarantine "$DEST_BIN" 2>/dev/null || true
fi

echo "Installed binary: ${DEST_BIN} ($("$DEST_BIN" --version))"

IFS=',' read -ra TARGETS <<< "$TARGET"
for t in "${TARGETS[@]}"; do
  t_trimmed="$(echo "$t" | xargs)"
  [[ -z "$t_trimmed" ]] && continue
  echo ""
  echo "Configuring harness: ${t_trimmed}..."
  "$DEST_BIN" install "$t_trimmed" --bin "$DEST_BIN"
done

echo ""
"$DEST_BIN" doctor || true

if [[ ":${PATH}:" != *":${BIN_DIR}:"* ]]; then
  echo ""
  echo "Tip: add WikiMem to your shell PATH:"
  echo "  export PATH=\"${BIN_DIR}:\$PATH\""
fi
