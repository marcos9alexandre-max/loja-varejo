#!/bin/sh
# Gera LojaVarejo.exe (Windows) e o instalador LojaVarejo-Setup-<versao>.exe
set -e
cd "$(dirname "$0")"
VERSION=${VERSION:-1.0.0}
mkdir -p build/dist
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath \
  -ldflags "-H=windowsgui -s -w -X main.Version=$VERSION" -o build/dist/LojaVarejo.exe .
sed 's/$/\r/' build/LEIA-ME.txt > build/dist/LEIA-ME.txt
cd build && makensis -V2 -DVERSION=$VERSION installer.nsi
ls -la dist
