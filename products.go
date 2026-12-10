package main

import (
	"database/sql"
	"encoding/csv"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
)

type Variant struct {
	ID        int64    `json:"id"`
	ProductID int64    `json:"product_id"`
	Name      string   `json:"name"`
	Barcode   string   `json:"barcode"`
	SKU       string   `json:"sku"`
	Price     *int64   `json:"price"`
	Cost      *int64   `json:"cost"`
	Stock     float64  `json:"stock"`
	MinStock  float64  `json:"min_stock"`
	Active    bool     `json:"active"`
	EffPrice  int64    `json:"eff_price"`
	EffCost   int64    `json:"eff_cost"`
	InitStock *float64 `json:"init_stock,omitempty"`
}

type Product struct {
	ID           int64     `json:"id"`
	Name         string    `json:"name"`
	CategoryID   *int64    `json:"category_id"`
	CategoryName string    `json:"category_name"`
	Unit         string    `json:"unit"`
	Cost         int64     `json:"cost"`
	Price        int64     `json:"price"`
	Active       bool      `json:"active"`
	NCM          string    `json:"ncm"`
	CEST         string    `json:"cest"`
	CFOP         string    `json:"cfop"`
	Origem       string    `json:"origem"`
	CSOSN        string    `json:"csosn"`
	Notes        string    `json:"notes"`
	Variants     []Variant `json:"variants"`
}

// Item retornado para o PDV.
type SellItem struct {
	VariantID   int64   `json:"variant_id"`
	ProductID   int64   `json:"product_id"`
	Description string  `json:"description"`
	Barcode     string  `json:"barcode"`
	Unit        string  `json:"unit"`
	Price       int64   `json:"price"`
	Stock       float64 `json:"stock"`
}

const sellItemSQL = `SELECT v.id, p.id, p.name || CASE WHEN v.name<>'' THEN ' - ' || v.name ELSE '' END,
	COALESCE(v.barcode,''), p.unit, COALESCE(v.price,p.price), v.stock
	FROM variants v JOIN products p ON p.id=v.product_id WHERE v.active=1 AND p.active=1 `

func scanSellItems(rows *sql.Rows) []SellItem {
	defer rows.Close()
	out := []SellItem{}
	for rows.Next() {
		var s SellItem
		rows.Scan(&s.VariantID, &s.ProductID, &s.Description, &s.Barcode, &s.Unit, &s.Price, &s.Stock)
		out = append(out, s)
	}
	return out
}

func (a *App) lookup(w http.ResponseWriter, r *http.Request) (any, error) {
	code := strings.TrimSpace(r.URL.Query().Get("code"))
	if code == "" {
		return nil, bad("Informe o código.")
	}
	rows, err := a.db.Query(sellItemSQL+"AND (v.barcode=? OR (v.sku<>'' AND v.sku=?)) LIMIT 2", code, code)
	if err != nil {
		return nil, err
	}
	items := scanSellItems(rows)
	if len(items) == 0 {
		return nil, notFound("Produto não encontrado: " + code)
	}
	return items[0], nil
}

func likeTerms(q string) (string, []any) {
	var conds []string
	var args []any
	for _, t := range strings.Fields(q) {
		conds = append(conds, "(p.name LIKE ? OR v.name LIKE ? OR v.barcode LIKE ? OR v.sku LIKE ?)")
		like := "%" + t + "%"
		args = append(args, like, like, like, like)
	}
	if len(conds) == 0 {
		return "", nil
	}
	return " AND " + strings.Join(conds, " AND "), args
}

func (a *App) searchVariants(w http.ResponseWriter, r *http.Request) (any, error) {
	cond, args := likeTerms(r.URL.Query().Get("q"))
	rows, err := a.db.Query(sellItemSQL+cond+" ORDER BY p.name, v.name LIMIT 60", args...)
	if err != nil {
		return nil, err
	}
	return scanSellItems(rows), nil
}

func (a *App) loadVariants(where string, args ...any) ([]Variant, error) {
	rows, err := a.db.Query(`SELECT v.id,v.product_id,v.name,COALESCE(v.barcode,''),v.sku,v.price,v.cost,v.stock,v.min_stock,v.active,
		COALESCE(v.price,p.price),COALESCE(v.cost,p.cost) FROM variants v JOIN products p ON p.id=v.product_id WHERE `+where+` ORDER BY v.id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Variant{}
	for rows.Next() {
		var v Variant
		var price, cost sql.NullInt64
		rows.Scan(&v.ID, &v.ProductID, &v.Name, &v.Barcode, &v.SKU, &price, &cost, &v.Stock, &v.MinStock, &v.Active, &v.EffPrice, &v.EffCost)
		if price.Valid {
			v.Price = &price.Int64
		}
		if cost.Valid {
			v.Cost = &cost.Int64
		}
		out = append(out, v)
	}
	return out, nil
}

const productCols = `p.id,p.name,p.category_id,COALESCE(c.name,''),p.unit,p.cost,p.price,p.active,p.ncm,p.cest,p.cfop,p.origem,p.csosn,p.notes`

func scanProduct(sc interface{ Scan(...any) error }) (Product, error) {
	var p Product
	var cat sql.NullInt64
	err := sc.Scan(&p.ID, &p.Name, &cat, &p.CategoryName, &p.Unit, &p.Cost, &p.Price, &p.Active, &p.NCM, &p.CEST, &p.CFOP, &p.Origem, &p.CSOSN, &p.Notes)
	if cat.Valid {
		p.CategoryID = &cat.Int64
	}
	return p, err
}

func (a *App) getProduct(id int64) (*Product, error) {
	p, err := scanProduct(a.db.QueryRow("SELECT "+productCols+" FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE p.id=?", id))
	if err == sql.ErrNoRows {
		return nil, notFound("Produto não encontrado.")
	}
	if err != nil {
		return nil, err
	}
	p.Variants, err = a.loadVariants("v.product_id=?", id)
	return &p, err
}

func (a *App) getProductH(w http.ResponseWriter, r *http.Request) (any, error) {
	return a.getProduct(pathID(r))
}

func (a *App) listProducts(w http.ResponseWriter, r *http.Request) (any, error) {
	q := r.URL.Query()
	where := "1=1"
	var args []any
	if q.Get("inactive") != "1" {
		where += " AND p.active=1"
	}
	if c := q.Get("category"); c != "" {
		where += " AND p.category_id=?"
		args = append(args, c)
	}
	if s := strings.TrimSpace(q.Get("q")); s != "" {
		for _, t := range strings.Fields(s) {
			where += " AND (p.name LIKE ? OR EXISTS(SELECT 1 FROM variants v WHERE v.product_id=p.id AND (v.barcode LIKE ? OR v.sku LIKE ? OR v.name LIKE ?)))"
			like := "%" + t + "%"
			args = append(args, like, like, like, like)
		}
	}
	if q.Get("low") == "1" {
		where += " AND EXISTS(SELECT 1 FROM variants v WHERE v.product_id=p.id AND v.active=1 AND v.stock <= v.min_stock)"
	}
	rows, err := a.db.Query("SELECT "+productCols+" FROM products p LEFT JOIN categories c ON c.id=p.category_id WHERE "+where+" ORDER BY p.name LIMIT 1000", args...)
	if err != nil {
		return nil, err
	}
	out := []Product{}
	idx := map[int64]int{}
	for rows.Next() {
		p, err := scanProduct(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		p.Variants = []Variant{}
		idx[p.ID] = len(out)
		out = append(out, p)
	}
	rows.Close()
	if len(out) > 0 {
		ids := make([]string, 0, len(out))
		for _, p := range out {
			ids = append(ids, strconv.FormatInt(p.ID, 10))
		}
		vs, err := a.loadVariants("v.active=1 AND v.product_id IN (" + strings.Join(ids, ",") + ")")
		if err != nil {
			return nil, err
		}
		for _, v := range vs {
			i := idx[v.ProductID]
			out[i].Variants = append(out[i].Variants, v)
		}
	}
	return out, nil
}

func ean13Check(d12 string) string {
	sum := 0
	for i, c := range d12 {
		n := int(c - '0')
		if i%2 == 1 {
			n *= 3
		}
		sum += n
	}
	return strconv.Itoa((10 - sum%10) % 10)
}

// nextBarcode gera um EAN-13 interno (prefixo 2xx, faixa de uso interno da loja).
func nextBarcode(q interface {
	QueryRow(string, ...any) *sql.Row
}, prefix string) string {
	if len(prefix) == 0 || len(prefix) > 6 {
		prefix = "200"
	}
	var max sql.NullString
	q.QueryRow("SELECT MAX(barcode) FROM variants WHERE length(barcode)=13 AND barcode LIKE ?", prefix+"%").Scan(&max)
	seq := int64(0)
	if max.Valid {
		seq, _ = strconv.ParseInt(max.String[len(prefix):12], 10, 64)
	}
	body := fmt.Sprintf("%s%0*d", prefix, 12-len(prefix), seq+1)
	return body + ean13Check(body)
}

func (a *App) nextBarcodeH(w http.ResponseWriter, r *http.Request) (any, error) {
	return map[string]string{"barcode": nextBarcode(a.db, a.cfg("prefixo_codigo_interno"))}, nil
}

func nullIfEmpty(s string) any {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	return strings.TrimSpace(s)
}

func (a *App) saveProduct(w http.ResponseWriter, r *http.Request) (any, error) {
	var p Product
	if err := decode(r, &p); err != nil {
		return nil, err
	}
	p.Name = strings.TrimSpace(p.Name)
	if p.Name == "" {
		return nil, bad("Informe o nome do produto.")
	}
	if p.Price < 0 || p.Cost < 0 {
		return nil, bad("Preço e custo não podem ser negativos.")
	}
	if p.Unit == "" {
		p.Unit = "UN"
	}
	if p.CFOP == "" {
		p.CFOP = "5102"
	}
	if p.Origem == "" {
		p.Origem = "0"
	}
	if p.CSOSN == "" {
		p.CSOSN = "102"
	}
	if len(p.Variants) == 0 {
		p.Variants = []Variant{{Active: true}}
	}
	id := pathID(r)
	if id == 0 {
		p.Active = true
	}
	u := currentUser(r)
	prefix := a.cfg("prefixo_codigo_interno")
	tx, err := a.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	ts := now()
	if id == 0 {
		res, err := tx.Exec(`INSERT INTO products(name,category_id,unit,cost,price,active,ncm,cest,cfop,origem,csosn,notes,created_at,updated_at)
			VALUES(?,?,?,?,?,1,?,?,?,?,?,?,?,?)`, p.Name, p.CategoryID, p.Unit, p.Cost, p.Price, p.NCM, p.CEST, p.CFOP, p.Origem, p.CSOSN, p.Notes, ts, ts)
		if err != nil {
			return nil, err
		}
		id, _ = res.LastInsertId()
	} else {
		res, err := tx.Exec(`UPDATE products SET name=?,category_id=?,unit=?,cost=?,price=?,active=?,ncm=?,cest=?,cfop=?,origem=?,csosn=?,notes=?,updated_at=? WHERE id=?`,
			p.Name, p.CategoryID, p.Unit, p.Cost, p.Price, p.Active, p.NCM, p.CEST, p.CFOP, p.Origem, p.CSOSN, p.Notes, ts, id)
		if err != nil {
			return nil, err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return nil, notFound("Produto não encontrado.")
		}
	}
	keep := []string{}
	activeCount := 0
	for _, v := range p.Variants {
		if v.Active {
			activeCount++
		}
		v.Barcode = strings.TrimSpace(v.Barcode)
		if v.Barcode == "*" { // gerar código interno
			v.Barcode = nextBarcode(tx, prefix)
		}
		if v.ID == 0 {
			res, err := tx.Exec(`INSERT INTO variants(product_id,name,barcode,sku,price,cost,stock,min_stock,active) VALUES(?,?,?,?,?,?,0,?,?)`,
				id, strings.TrimSpace(v.Name), nullIfEmpty(v.Barcode), strings.TrimSpace(v.SKU), v.Price, v.Cost, v.MinStock, v.Active)
			if err != nil {
				return nil, err
			}
			v.ID, _ = res.LastInsertId()
			if v.InitStock != nil && *v.InitStock != 0 {
				cost := v.Cost
				if cost == nil {
					cost = &p.Cost
				}
				if err := applyStock(tx, v.ID, "inicial", *v.InitStock, false, cost, "Estoque inicial", u.ID, nil); err != nil {
					return nil, err
				}
			}
		} else {
			res, err := tx.Exec(`UPDATE variants SET name=?,barcode=?,sku=?,price=?,cost=?,min_stock=?,active=? WHERE id=? AND product_id=?`,
				strings.TrimSpace(v.Name), nullIfEmpty(v.Barcode), strings.TrimSpace(v.SKU), v.Price, v.Cost, v.MinStock, v.Active, v.ID, id)
			if err != nil {
				return nil, err
			}
			if n, _ := res.RowsAffected(); n == 0 {
				return nil, bad("Variação inválida.")
			}
		}
		keep = append(keep, strconv.FormatInt(v.ID, 10))
	}
	if activeCount == 0 {
		return nil, bad("O produto precisa de pelo menos uma variação ativa.")
	}
	// variações removidas da tela são desativadas (mantém histórico)
	if _, err := tx.Exec("UPDATE variants SET active=0 WHERE product_id=? AND id NOT IN ("+strings.Join(keep, ",")+")", id); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return a.getProduct(id)
}

// applyStock altera o estoque e registra a movimentação. Se absolute=true, qty é o novo saldo.
func applyStock(tx *sql.Tx, variantID int64, typ string, qty float64, absolute bool, unitCost *int64, note string, userID int64, saleID *int64) error {
	var cur float64
	if err := tx.QueryRow("SELECT stock FROM variants WHERE id=?", variantID).Scan(&cur); err != nil {
		if err == sql.ErrNoRows {
			return bad("Variação não encontrada.")
		}
		return err
	}
	delta := qty
	if absolute {
		delta = qty - cur
	}
	after := math.Round((cur+delta)*1000) / 1000
	if _, err := tx.Exec("UPDATE variants SET stock=? WHERE id=?", after, variantID); err != nil {
		return err
	}
	_, err := tx.Exec(`INSERT INTO stock_moves(variant_id,type,qty,stock_after,unit_cost,note,user_id,sale_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)`,
		variantID, typ, delta, after, unitCost, note, userID, saleID, now())
	return err
}

func (a *App) stockMove(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		VariantID int64   `json:"variant_id"`
		Type      string  `json:"type"`
		Qty       float64 `json:"qty"`
		Note      string  `json:"note"`
	}
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	absolute := false
	qty := in.Qty
	switch in.Type {
	case "ajuste":
		absolute = true
	case "perda", "saida":
		qty = -math.Abs(in.Qty)
	case "entrada":
		qty = math.Abs(in.Qty)
	default:
		return nil, bad("Tipo de movimentação inválido.")
	}
	if !absolute && qty == 0 {
		return nil, bad("Informe a quantidade.")
	}
	tx, err := a.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if err := applyStock(tx, in.VariantID, in.Type, qty, absolute, nil, in.Note, currentUser(r).ID, nil); err != nil {
		return nil, err
	}
	return nil, tx.Commit()
}

// stockEntry: entrada de mercadoria (nota do fornecedor) com vários itens, atualizando custo.
func (a *App) stockEntry(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		Note  string `json:"note"`
		Items []struct {
			VariantID  int64   `json:"variant_id"`
			Qty        float64 `json:"qty"`
			UnitCost   *int64  `json:"unit_cost"`
			UpdateCost bool    `json:"update_cost"`
		} `json:"items"`
	}
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if len(in.Items) == 0 {
		return nil, bad("Adicione pelo menos um item.")
	}
	tx, err := a.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	uid := currentUser(r).ID
	for _, it := range in.Items {
		if it.Qty <= 0 {
			return nil, bad("Quantidade deve ser maior que zero.")
		}
		if err := applyStock(tx, it.VariantID, "entrada", it.Qty, false, it.UnitCost, in.Note, uid, nil); err != nil {
			return nil, err
		}
		if it.UpdateCost && it.UnitCost != nil {
			var pid int64
			var vcost sql.NullInt64
			tx.QueryRow("SELECT product_id, cost FROM variants WHERE id=?", it.VariantID).Scan(&pid, &vcost)
			if vcost.Valid {
				tx.Exec("UPDATE variants SET cost=? WHERE id=?", *it.UnitCost, it.VariantID)
			} else {
				tx.Exec("UPDATE products SET cost=? WHERE id=?", *it.UnitCost, pid)
			}
		}
	}
	return nil, tx.Commit()
}

func (a *App) listStockMoves(w http.ResponseWriter, r *http.Request) (any, error) {
	q := r.URL.Query()
	where := "1=1"
	var args []any
	if v := q.Get("variant_id"); v != "" {
		where += " AND m.variant_id=?"
		args = append(args, v)
	}
	if v := q.Get("product_id"); v != "" {
		where += " AND v.product_id=?"
		args = append(args, v)
	}
	if v := q.Get("from"); v != "" {
		where += " AND m.created_at >= ?"
		args = append(args, v+" 00:00:00")
	}
	if v := q.Get("to"); v != "" {
		where += " AND m.created_at <= ?"
		args = append(args, v+" 23:59:59")
	}
	if v := q.Get("type"); v != "" {
		where += " AND m.type=?"
		args = append(args, v)
	}
	rows, err := a.db.Query(`SELECT m.id,m.created_at,m.type,m.qty,m.stock_after,COALESCE(m.unit_cost,0),m.note,COALESCE(u.name,''),m.sale_id,
		p.name || CASE WHEN v.name<>'' THEN ' - ' || v.name ELSE '' END
		FROM stock_moves m JOIN variants v ON v.id=m.variant_id JOIN products p ON p.id=v.product_id LEFT JOIN users u ON u.id=m.user_id
		WHERE `+where+` ORDER BY m.id DESC LIMIT 500`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	type mv struct {
		ID          int64   `json:"id"`
		CreatedAt   string  `json:"created_at"`
		Type        string  `json:"type"`
		Qty         float64 `json:"qty"`
		StockAfter  float64 `json:"stock_after"`
		UnitCost    int64   `json:"unit_cost"`
		Note        string  `json:"note"`
		User        string  `json:"user"`
		SaleID      *int64  `json:"sale_id"`
		Description string  `json:"description"`
	}
	out := []mv{}
	for rows.Next() {
		var m mv
		rows.Scan(&m.ID, &m.CreatedAt, &m.Type, &m.Qty, &m.StockAfter, &m.UnitCost, &m.Note, &m.User, &m.SaleID, &m.Description)
		out = append(out, m)
	}
	return out, nil
}

// parseMoney aceita "12,50", "12.50", "1.234,56".
func parseMoney(s string) (int64, error) {
	s = strings.TrimSpace(strings.ReplaceAll(s, "R$", ""))
	if s == "" {
		return 0, nil
	}
	if strings.Contains(s, ",") {
		s = strings.ReplaceAll(s, ".", "")
		s = strings.ReplaceAll(s, ",", ".")
	}
	f, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if err != nil {
		return 0, err
	}
	return int64(math.Round(f * 100)), nil
}

func parseQty(s string) float64 {
	s = strings.TrimSpace(strings.ReplaceAll(s, ",", "."))
	f, _ := strconv.ParseFloat(s, 64)
	return f
}

// importProducts importa CSV (separador ; ou ,) com cabeçalho:
// nome;codigo_barras;preco;custo;estoque;estoque_minimo;categoria;unidade;ncm
func (a *App) importProducts(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct{ CSV string }
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	text := strings.TrimPrefix(in.CSV, "\ufeff")
	first := strings.SplitN(text, "\n", 2)[0]
	cr := csv.NewReader(strings.NewReader(text))
	cr.Comma = ';'
	if !strings.Contains(first, ";") {
		cr.Comma = ','
	}
	cr.FieldsPerRecord = -1
	cr.LazyQuotes = true
	recs, err := cr.ReadAll()
	if err != nil {
		return nil, bad("Não consegui ler o arquivo: " + err.Error())
	}
	if len(recs) < 2 {
		return nil, bad("O arquivo não tem linhas de produtos.")
	}
	col := map[string]int{}
	for i, h := range recs[0] {
		h = strings.ToLower(strings.TrimSpace(h))
		h = strings.NewReplacer("ç", "c", "ã", "a", "é", "e", "í", "i", "ó", "o", " ", "_").Replace(h)
		col[h] = i
	}
	get := func(rec []string, names ...string) string {
		for _, n := range names {
			if i, ok := col[n]; ok && i < len(rec) {
				return strings.TrimSpace(rec[i])
			}
		}
		return ""
	}
	if _, ok := col["nome"]; !ok {
		if _, ok2 := col["descricao"]; !ok2 {
			return nil, bad("O arquivo precisa ter uma coluna 'nome'.")
		}
	}
	uid := currentUser(r).ID
	prefix := a.cfg("prefixo_codigo_interno")
	tx, err := a.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	created, skipped := 0, []string{}
	catCache := map[string]int64{}
	for ln, rec := range recs[1:] {
		name := get(rec, "nome", "descricao")
		if name == "" {
			continue
		}
		barcode := get(rec, "codigo_barras", "codigo", "ean", "gtin")
		price, err1 := parseMoney(get(rec, "preco", "preco_venda", "valor"))
		cost, err2 := parseMoney(get(rec, "custo", "preco_custo"))
		if err1 != nil || err2 != nil {
			skipped = append(skipped, fmt.Sprintf("linha %d (%s): preço inválido", ln+2, name))
			continue
		}
		if barcode != "" {
			var n int
			tx.QueryRow("SELECT COUNT(*) FROM variants WHERE barcode=?", barcode).Scan(&n)
			if n > 0 {
				skipped = append(skipped, fmt.Sprintf("linha %d (%s): código %s já existe", ln+2, name, barcode))
				continue
			}
		} else {
			barcode = nextBarcode(tx, prefix)
		}
		var catID any
		if cname := get(rec, "categoria"); cname != "" {
			key := strings.ToLower(cname)
			if id, ok := catCache[key]; ok {
				catID = id
			} else {
				var id int64
				if tx.QueryRow("SELECT id FROM categories WHERE name=?", cname).Scan(&id) != nil {
					res, err := tx.Exec("INSERT INTO categories(name) VALUES(?)", cname)
					if err != nil {
						return nil, err
					}
					id, _ = res.LastInsertId()
				}
				catCache[key] = id
				catID = id
			}
		}
		unit := strings.ToUpper(get(rec, "unidade", "un"))
		if unit == "" {
			unit = "UN"
		}
		ts := now()
		res, err := tx.Exec(`INSERT INTO products(name,category_id,unit,cost,price,ncm,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)`,
			name, catID, unit, cost, price, get(rec, "ncm"), ts, ts)
		if err != nil {
			return nil, err
		}
		pid, _ := res.LastInsertId()
		res, err = tx.Exec("INSERT INTO variants(product_id,name,barcode,min_stock) VALUES(?, '', ?, ?)", pid, barcode, parseQty(get(rec, "estoque_minimo", "minimo")))
		if err != nil {
			return nil, err
		}
		vid, _ := res.LastInsertId()
		if st := parseQty(get(rec, "estoque", "quantidade", "qtd")); st != 0 {
			if err := applyStock(tx, vid, "inicial", st, false, &cost, "Importação", uid, nil); err != nil {
				return nil, err
			}
		}
		created++
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return map[string]any{"created": created, "skipped": skipped}, nil
}
