# Loja Varejo (Fase 1)

PDV, produtos com variações e código de barras, estoque, caixa, vendas, relatórios e usuários.
Um único executável (Go) com banco SQLite embutido e interface web servida localmente,
aberta como janela de aplicativo pelo Edge (`--app`). Sem servidor de banco, sem runtime para instalar.

## Estrutura
- `main.go` – inicialização, pasta de dados, abre a janela, instância única (porta 8765).
- `db.go` – esquema/migrações (PRAGMA user_version), configurações padrão, backup diário (VACUUM INTO).
- `api.go` – login/sessões, permissões (caixa < gerente < admin), usuários, configurações, categorias.
- `products.go` – produtos, variações, código interno EAN-13 (prefixo 200), estoque, importação CSV.
- `sales.go` – caixa (abertura, sangria, suprimento, fechamento), vendas, cancelamento, relatórios.
- `customers.go` – clientes, crediário (parcelas, recebimentos, contas a receber).
- `drives_*.go` – lista pen drives para o backup.
- `fiscal.go` – interface `EmissorNFCe` (Fase 2: plugar ACBrLib ou API de emissão).
- `web/` – front-end (JS puro, sem build). Embutido no .exe via `go:embed`.
- `build/` – ícone, script NSIS do instalador e LEIA-ME.

Valores em centavos (inteiros). Dados no Windows: `C:\ProgramData\LojaVarejo` (ou `LOJA_DADOS`).

## Rodar em desenvolvimento
    go run . -porta 8765          # abre o navegador
    LOJA_DADOS=./dados go run . -sem-janela

## Gerar instalador Windows (de Linux/WSL)
Precisa de Go 1.26+ e `makensis` (pacote `nsis`).

    ./build.sh                    # gera build/dist/LojaVarejo.exe e LojaVarejo-Setup-1.0.0.exe
    VERSION=1.2.0 ./build.sh
    VERSION=1.2.0 ./release.sh   # zip completo de entrega (instalador, portátil, fonte, LEIA-ME)

Parâmetros do exe: `-porta N`, `-sem-janela`, `-rede` (aceita conexões da rede local, para um 2º caixa no futuro).

## Atualização automática
O sistema consulta `https://raw.githubusercontent.com/marcos9alexandre-max/loja-varejo-releases/main/latest.json`
ao abrir e a cada 6 horas (sem internet, nada acontece). Com versão nova, aparece um aviso no menu; o gerente
clica em "Atualizar agora": backup → download → conferência do SHA-256 → instalador em modo silencioso (`/S`),
que fecha o sistema, atualiza e reabre. Os dados (ProgramData) não são tocados.

Para publicar uma versão (copia o instalador para `versoes/` do repositório público e atualiza o `latest.json`):

    VERSION=1.3.0 NOTES="O que mudou" ./publish.sh
