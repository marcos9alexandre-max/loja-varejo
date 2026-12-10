#!/bin/sh
# Publica uma versão nova para a atualização automática dos clientes.
# Uso: VERSION=1.2.0 NOTES="O que mudou" ./publish.sh
# Requer: gh autenticado com acesso de escrita ao repositório público de releases.
set -e
cd "$(dirname "$0")"
: "${VERSION:?defina VERSION, ex.: VERSION=1.2.0}"
REPO=${RELEASES_REPO:-marcos9alexandre-max/loja-varejo-releases}
NOTES=${NOTES:-"Versão $VERSION"}
VERSION=$VERSION ./release.sh
SETUP=build/dist/LojaVarejo-Setup-$VERSION.exe
SHA=$(sha256sum "$SETUP" | cut -d' ' -f1)
TAG=v$VERSION
python3 - "$VERSION" "$REPO" "$SHA" "$NOTES" > build/dist/latest.json <<'PY'
import json, sys, datetime
v, repo, sha, notes = sys.argv[1:5]
print(json.dumps({"version": v, "setup_url": f"https://github.com/{repo}/releases/download/v{v}/LojaVarejo-Setup-{v}.exe",
  "sha256": sha, "notes": notes, "published": datetime.date.today().isoformat()}, ensure_ascii=False, indent=1))
PY
BODY=$(python3 -c "import json,sys;print(json.dumps({'tag_name':sys.argv[1],'name':'Loja Varejo '+sys.argv[2],'body':sys.argv[3],'make_latest':'true'}))" "$TAG" "$VERSION" "$NOTES")
ID=$(echo "$BODY" | gh api -X POST "repos/$REPO/releases" --input - --jq .id)
for f in "$SETUP" build/dist/latest.json; do
  gh api -X POST -H "Content-Type: application/octet-stream" \
    "https://uploads.github.com/repos/$REPO/releases/$ID/assets?name=$(basename "$f")" --input "$f" --jq .browser_download_url
done
echo "Publicado $TAG em https://github.com/$REPO/releases/tag/$TAG"
