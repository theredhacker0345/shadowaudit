#!/usr/bin/env bash
# shadowaudit GitLab migration script
# Run this from YOUR machine (not the server — server IP is blocked by GitLab Cloudflare)
#
# Prerequisites:
#   1. Create a public repo at https://gitlab.com/projects/new
#      - Project name: shadowaudit
#      - Visibility: Public
#      - DON'T initialize with README
#   2. Have your GitLab PAT ready (glpat-...)
#   3. Run this script from the shadowaudit project directory

set -e

GITLAB_TOKEN="glpat-AIIHuMSjtpu3nUFWbxqR4GM6MQpvOJEKdTpqbGI4aA8.01.171ocnybp"
GITLAB_URL="https://oauth2:${GITLAB_TOKEN}@gitlab.com/theredhacker0345/shadowaudit.git"

echo "=== shadowaudit GitLab Migration ==="
echo ""

# Add GitLab as the new origin
echo "1. Adding GitLab remote..."
git remote remove origin 2>/dev/null || true
git remote remove mirror 2>/dev/null || true
git remote add origin "${GITLAB_URL}"

# Push all code
echo "2. Pushing main branch..."
git push -u origin main

# Push all tags
echo "3. Pushing all tags..."
git push origin --tags

echo ""
echo "✓ Migration complete!"
echo ""
echo "Your repo is now at: https://gitlab.com/theredhacker0345/shadowaudit"
echo ""
echo "=== Next steps ==="
echo "1. Update npm package.json repository URL (already done in code)"
echo "2. Deploy docs site (see docs-deploy.sh)"
echo "3. Share your GitLab repo link!"
