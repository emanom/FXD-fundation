#!/usr/bin/env bash
# Copy pandoc-fxd modules into a local Pandoc checkout for upstream PR prep.
# Usage: ./scripts/prepare-upstream.sh /path/to/pandoc

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${1:-}"

if [[ -z "$DEST" || ! -d "$DEST/src" ]]; then
  echo "Usage: $0 /path/to/pandoc" >&2
  exit 1
fi

copy() {
  local src="$1" dst="$2"
  mkdir -p "$(dirname "$dst")"
  cp "$src" "$dst"
  echo "copied $dst"
}

copy "$ROOT/src/Text/Pandoc/Readers/FXD.hs" "$DEST/src/Text/Pandoc/Readers/FXD.hs"
copy "$ROOT/src/Text/Pandoc/Writers/FXD.hs" "$DEST/src/Text/Pandoc/Writers/FXD.hs"

for f in "$ROOT"/src/Text/Pandoc/FXD/*.hs; do
  copy "$f" "$DEST/src/Text/Pandoc/FXD/$(basename "$f")"
done

echo ""
echo "Next steps (manual):"
echo "  1. Add zip-archive, cryptonite, memory, base16-bytestring, base64-bytestring to pandoc.cabal"
echo "  2. Register fxd in reader/writer dispatch (ByteString reader for .fxd input)"
echo "  3. Add golden tests under test/fxd/ using corpus/files/*.fxd"
echo "  See UPSTREAM.md for the full checklist."
