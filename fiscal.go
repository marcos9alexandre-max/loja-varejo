package main

// Módulo fiscal (NFC-e) - PREPARADO para a Fase 2.
//
// A venda já grava tudo o que a NFC-e precisa: itens com NCM/CFOP/CSOSN/origem,
// desconto rateado por item, formas de pagamento, CPF/CNPJ do consumidor e
// status fiscal (nao_emitida / pendente / autorizada / rejeitada / cancelada).
//
// Para ativar, falta: certificado digital A1 (.pfx) da loja, CSC (ID e token)
// gerado na SEFAZ do estado, inscrição estadual e regime tributário.
// A implementação do Emissor (ex.: via ACBrLib NFe DLL, ou serviço externo de
// emissão por API) entra atrás da interface abaixo, sem mudar o PDV.

import (
	"net/http"
	"strings"
)

type ResultadoNFCe struct {
	Numero    int64
	Chave     string
	Protocolo string
	XML       string
	Mensagem  string
}

type EmissorNFCe interface {
	Emitir(a *App, saleID int64) (*ResultadoNFCe, error)
	Cancelar(a *App, saleID int64, motivo string) error
}

// emissor ativo: nil até a integração ser instalada.
var emissor EmissorNFCe

func (a *App) fiscalPending() []string {
	c := a.getConfig()
	var miss []string
	req := []struct{ key, label string }{
		{"loja_cnpj", "CNPJ da loja"}, {"loja_ie", "Inscrição estadual"}, {"loja_razao", "Razão social"},
		{"loja_endereco", "Endereço"}, {"loja_cidade", "Cidade"}, {"loja_uf", "UF"}, {"loja_cep", "CEP"},
		{"loja_codigo_municipio", "Código IBGE do município"},
		{"fiscal_csc_id", "ID do CSC (SEFAZ)"}, {"fiscal_csc_token", "Token CSC (SEFAZ)"},
		{"fiscal_certificado", "Certificado digital A1 (.pfx)"},
	}
	for _, r := range req {
		if strings.TrimSpace(c[r.key]) == "" {
			miss = append(miss, r.label)
		}
	}
	if emissor == nil {
		miss = append(miss, "Módulo de emissão NFC-e (Fase 2)")
	}
	return miss
}

func (a *App) fiscalCheck(w http.ResponseWriter, r *http.Request) (any, error) {
	var noNCM int
	a.db.QueryRow("SELECT COUNT(*) FROM products WHERE active=1 AND length(ncm)<>8").Scan(&noNCM)
	return map[string]any{"pending_config": a.fiscalPending(), "products_without_ncm": noNCM}, nil
}

func (a *App) emitNFCe(w http.ResponseWriter, r *http.Request) (any, error) {
	if miss := a.fiscalPending(); len(miss) > 0 {
		return nil, bad("NFC-e ainda não configurada. Falta: " + strings.Join(miss, ", "))
	}
	id := pathID(r)
	res, err := emissor.Emitir(a, id)
	if err != nil {
		a.db.Exec("UPDATE sales SET fiscal_status='rejeitada', fiscal_msg=? WHERE id=?", err.Error(), id)
		return nil, bad("NFC-e rejeitada: " + err.Error())
	}
	_, err = a.db.Exec("UPDATE sales SET fiscal_status='autorizada', fiscal_number=?, fiscal_key=?, fiscal_protocol=?, fiscal_xml=?, fiscal_msg=? WHERE id=?",
		res.Numero, res.Chave, res.Protocolo, res.XML, res.Mensagem, id)
	if err != nil {
		return nil, err
	}
	return a.getSale(id)
}
