#!/bin/sh
# Publica uma versão nova para a atualização automática dos clientes.
# Uso: VERSION=1.3.0 NOTES="O que mudou" ./publish.sh
# Copia o instalador para versoes/ no repositório público loja-varejo-releases,
# atualiza o latest.json e faz push. Os sistemas instalados pegam a versão em até 6 horas.
set -e
cd "$(dirname "$0")"
: "${VERSION:?defina VERSION, ex.: VERSION=1.3.0}"
REPO=${RELEASES_REPO:-marcos9alexandre-max/loja-varejo-releases}
DIR=${RELEASES_DIR:-../loja-varejo-releases}
NOTES=${NOTES:-"Versão $VERSION"}
[ "$SKIP_BUILD" = 1 ] || VERSION=$VERSION ./release.sh
SETUP=build/dist/LojaVarejo-Setup-$VERSION.exe
[ -d "$DIR/.git" ] || git clone "https://github.com/$REPO" "$DIR"
mkdir -p "$DIR/versoes"
cp "$SETUP" "$DIR/versoes/"
SHA=$(sha256sum "$SETUP" | cut -d' ' -f1)
python3 - "$VERSION" "$REPO" "$SHA" "$NOTES" > "$DIR/latest.json" <<'PY'
import json, sys, datetime
v, repo, sha, notes = sys.argv[1:5]
print(json.dumps({"version": v, "setup_url": f"https://raw.githubusercontent.com/{repo}/main/versoes/LojaVarejo-Setup-{v}.exe",
  "sha256": sha, "notes": notes, "published": datetime.date.today().isoformat()}, ensure_ascii=False, indent=1))
PY
cd "$DIR"
git add latest.json "versoes/LojaVarejo-Setup-$VERSION.exe"
git commit -m "Versão $VERSION"
git -c push.negotiate=true push origin HEAD:main
echo "Publicado: https://github.com/$REPO (versão $VERSION)"
