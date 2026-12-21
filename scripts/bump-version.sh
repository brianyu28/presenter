#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

CURRENT_VERSION="$(jq -r '.version' "$REPO_ROOT/package.json")"
echo "Current version: $CURRENT_VERSION"

# Prompt for version number
read -p "New version number: " VERSION

if [[ -z "$VERSION" ]]; then
  echo "Error: version number cannot be empty." >&2
  exit 1
fi

echo "Bumping to version $VERSION..."

# Update root package.json
tmp=$(mktemp)
jq --arg v "$VERSION" '.version = $v' "$REPO_ROOT/package.json" > "$tmp" && mv "$tmp" "$REPO_ROOT/package.json"
echo "  Updated package.json"

# Update create-presenter package.json
tmp=$(mktemp)
jq --arg v "$VERSION" '.version = $v' "$REPO_ROOT/packages/create-presenter/package.json" > "$tmp" && mv "$tmp" "$REPO_ROOT/packages/create-presenter/package.json"
echo "  Updated packages/create-presenter/package.json"

# Update presenter dependency in templates
for TEMPLATE in presentation relay-cloudflare relay-docker; do
  TEMPLATE_PACKAGE="packages/create-presenter/src/templates/$TEMPLATE/package.json"
  tmp=$(mktemp)
  jq --arg v "^$VERSION" '.dependencies.presenter = $v' "$REPO_ROOT/$TEMPLATE_PACKAGE" > "$tmp" && mv "$tmp" "$REPO_ROOT/$TEMPLATE_PACKAGE"
  echo "  Updated $TEMPLATE_PACKAGE"
done

for TEMPLATE in lib-built lib-source; do
  TEMPLATE_PACKAGE="packages/create-presenter/src/templates/$TEMPLATE/package.json"
  tmp=$(mktemp)
  jq --arg v "$VERSION" '.peerDependencies.presenter = ">=" + $v | .devDependencies.presenter = "^" + $v' "$REPO_ROOT/$TEMPLATE_PACKAGE" > "$tmp" && mv "$tmp" "$REPO_ROOT/$TEMPLATE_PACKAGE"
  echo "  Updated $TEMPLATE_PACKAGE"
done

echo "Done. Version bumped to $VERSION."
