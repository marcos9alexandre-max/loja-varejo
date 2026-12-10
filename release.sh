#!/bin/sh
# Gera a versão completa para entrega: instalador, versão portátil, código-fonte e LEIA-ME num único zip.
# Uso: VERSION=1.2.0 ./release.sh [pasta-de-saida]
set -e
cd "$(dirname "$0")"
VERSION=${VERSION:-1.0.0}
OUT=${1:-build/release}
VERSION=$VERSION ./build.sh
TMP=$(mktemp -d)
mkdir -p "$TMP/sistema-varejo-$VERSION"
cp build/dist/LojaVarejo-Setup-$VERSION.exe "$TMP/sistema-varejo-$VERSION/"
cp build/dist/LojaVarejo.exe "$TMP/sistema-varejo-$VERSION/LojaVarejo-portatil.exe"
cp build/dist/LEIA-ME.txt "$TMP/sistema-varejo-$VERSION/"
git archive --format=zip --prefix=codigo-fonte/ -o "$TMP/sistema-varejo-$VERSION/codigo-fonte.zip" HEAD
mkdir -p "$OUT"
(cd "$TMP" && zip -qr "sistema-varejo-$VERSION.zip" "sistema-varejo-$VERSION")
cp "$TMP/sistema-varejo-$VERSION.zip" "$OUT/"
rm -rf "$TMP"
ls -la "$OUT/sistema-varejo-$VERSION.zip"
