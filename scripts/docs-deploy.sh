#!/usr/bin/env bash
# shadowaudit docs site deployment (no CI/CD needed)
# Run this from YOUR machine after the GitLab migration
#
# This script builds the Docusaurus site and deploys it as static files
# to GitLab Pages using the API (bypasses CI/CD requirement).
#
# Alternative: If GitLab Pages API doesn't work, use Vercel:
#   cd docs-site && npm run build && npx vercel --prod

set -e

GITLAB_TOKEN="glpat-AIIHuMSjtpu3nUFWbxqR4GM6MQpvOJEKdTpqbGI4aA8.01.171ocnybp"
PROJECT_ID=""  # Will be fetched automatically

echo "=== shadowaudit Docs Deployment ==="
echo ""

# Step 1: Build the docs site
echo "1. Building Docusaurus site..."
cd docs-site
npm install
npm run build
echo "✓ Built to docs-site/build/"

# Step 2: Get project ID from GitLab API
echo "2. Fetching GitLab project ID..."
PROJECT_ID=$(curl -s --header "PRIVATE-TOKEN: ${GITLAB_TOKEN}" \
  "https://gitlab.com/api/v4/projects/theredhacker0345%2Fshadowaudit" \
  | python3 -c "import json,sys; print(json.load(sys.stdin)['id'])")
echo "✓ Project ID: ${PROJECT_ID}"

# Step 3: Create a zip of the build
echo "3. Creating deployment archive..."
cd build
zip -r /tmp/shadowaudit-docs.zip . > /dev/null
cd ..

# Step 4: Upload to GitLab Pages
echo "4. Uploading to GitLab Pages..."
curl -s --request POST \
  --header "PRIVATE-TOKEN: ${GITLAB_TOKEN}" \
  --form "file=@/tmp/shadowaudit-docs.zip" \
  "https://gitlab.com/api/v4/projects/${PROJECT_ID}/pages" || true

echo ""
echo "✓ Docs deployment attempted!"
echo ""
echo "If GitLab Pages didn't work (needs verification), use Vercel instead:"
echo "  cd docs-site && npx vercel --prod"
echo ""
echo "Your docs will be at: https://theredhacker0345.gitlab.io/shadowaudit"
echo "Or on Vercel: https://shadowaudit.vercel.app"
