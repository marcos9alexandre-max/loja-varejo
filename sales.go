package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

var errHandled = apiErr{0, "handled"}

var payMethods = map[string]string{"dinheiro": "Dinheiro", "debito": "Cartão de débito", "credito": "Cartão de crédito", "pix": "PIX", "outro": "Outro", "crediario": "Crediário"}

// ---------- Caixa ----------

type CashSummary struct {
	Session      map[string]any   `json:"session"`
	ByMethod     map[string]int64 `json:"by_method"`
	SalesCount   int              `json:"sales_count"`
	SalesTotal   int64            `json:"sales_total"`
	Canceled     int              `json:"canceled"`
	Sangrias     int64            `json:"sangrias"`
	Suprimentos  int64            `json:"suprimentos"`
	ExpectedCash int64            `json:"expected_cash"`
	Crediario    int64            `json:"crediario"`
	Receipts     map[string]int64 `json:"receipts"`
	ReceiptsTot  int64            `json:"receipts_total"`
	Moves        []map[string]any `json:"moves"`
}

func (a *App) openSessionID(q interface {
	QueryRow(string, ...any) *sql.Row
}) int64 {
	var id int64
	q.QueryRow("SELECT id FROM cash_sessions WHERE status='aberto' ORDER BY id DESC LIMIT 1").Scan(&id)
	return id
}

func (a *App) cashSummary(id int64) (*CashSummary, error) {
	s := &CashSummary{ByMethod: map[string]int64{}, Receipts: map[string]int64{}, Moves: []map[string]any{}}
	var (
		uid, opening             int64
		openedAt, status, notes  string
		closedAt                 sql.NullString
		counted, expected, uname string
		closedBy                 sql.NullString
	)
	err := a.db.QueryRow(`SELECT cs.user_id,cs.opening_amount,cs.opened_at,cs.status,cs.closed_at,cs.counted,cs.expected,cs.notes,u.name,cu.name
		FROM cash_sessions cs JOIN users u ON u.id=cs.user_id LEFT JOIN users cu ON cu.id=cs.closed_by WHERE cs.id=?`, id).
		Scan(&uid, &opening, &openedAt, &status, &closedAt, &counted, &expected, &notes, &uname, &closedBy)
	if err == sql.ErrNoRows {
		return nil, notFound("Caixa não encontrado.")
	}
	if err != nil {
		return nil, err
	}
	var cm, em map[string]int64
	json.Unmarshal([]byte(counted), &cm)
	json.Unmarshal([]byte(expected), &em)
	s.Session = map[string]any{"id": id, "user": uname, "opening_amount": opening, "opened_at": openedAt, "status": status,
		"closed_at": closedAt.String, "closed_by": closedBy.String, "counted": cm, "expected": em, "notes": notes}
	rows, err := a.db.Query(`SELECT p.method, SUM(p.amount-p.change_amount) FROM sale_payments p JOIN sales s ON s.id=p.sale_id
		WHERE s.session_id=? AND s.status='concluida' GROUP BY p.method`, id)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var m string
		var v int64
		rows.Scan(&m, &v)
		s.ByMethod[m] = v
	}
	rows.Close()
	a.db.QueryRow("SELECT COUNT(*), COALESCE(SUM(total),0) FROM sales WHERE session_id=? AND status='concluida'", id).Scan(&s.SalesCount, &s.SalesTotal)
	a.db.QueryRow("SELECT COUNT(*) FROM sales WHERE session_id=? AND status='cancelada'", id).Scan(&s.Canceled)
	rows, err = a.db.Query(`SELECT m.type,m.amount,m.note,m.created_at,COALESCE(u.name,'') FROM cash_moves m LEFT JOIN users u ON u.id=m.user_id WHERE m.session_id=? ORDER BY m.id`, id)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var t, note, at, un string
		var amt int64
		rows.Scan(&t, &amt, &note, &at, &un)
		if t == "sangria" {
			s.Sangrias += amt
		} else {
			s.Suprimentos += amt
		}
		s.Moves = append(s.Moves, map[string]any{"type": t, "amount": amt, "note": note, "created_at": at, "user": un})
	}
	rows.Close()
	// crediário não entra no caixa: vira parcelas a receber
	s.Crediario = s.ByMethod["crediario"]
	delete(s.ByMethod, "crediario")
	// recebimentos de parcelas entram no caixa pela forma em que foram pagos
	rows, err = a.db.Query("SELECT method, SUM(amount) FROM installment_payments WHERE session_id=? GROUP BY method", id)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var m string
		var v int64
		rows.Scan(&m, &v)
		s.Receipts[m] = v
		s.ReceiptsTot += v
		s.ByMethod[m] += v
	}
	rows.Close()
	s.ExpectedCash = opening + s.ByMethod["dinheiro"] + s.Suprimentos - s.Sangrias
	return s, nil
}

func (a *App) cashCurrent(w http.ResponseWriter, r *http.Request) (any, error) {
	id := a.openSessionID(a.db)
	if id == 0 {
		return map[string]any{"open": false}, nil
	}
	s, err := a.cashSummary(id)
	if err != nil {
		return nil, err
	}
	return map[string]any{"open": true, "summary": s}, nil
}

func (a *App) cashOpen(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		Amount int64 `json:"amount"`
	}
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if in.Amount < 0 {
		return nil, bad("Valor inválido.")
	}
	if a.openSessionID(a.db) != 0 {
		return nil, bad("O caixa já está aberto.")
	}
	res, err := a.db.Exec("INSERT INTO cash_sessions(user_id,opened_at,opening_amount) VALUES(?,?,?)", currentUser(r).ID, now(), in.Amount)
	if err != nil {
		return nil, err
	}
	id, _ := res.LastInsertId()
	return map[string]int64{"id": id}, nil
}

func (a *App) cashMove(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		Type   string          `json:"type"`
		Amount int64           `json:"amount"`
		Note   string          `json:"note"`
		Auth   *SupervisorAuth `json:"auth"`
	}
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if in.Type != "sangria" && in.Type != "suprimento" {
		return nil, bad("Tipo inválido.")
	}
	if in.Amount <= 0 {
		return nil, bad("Informe um valor maior que zero.")
	}
	id := a.openSessionID(a.db)
	if id == 0 {
		return nil, bad("O caixa está fechado.")
	}
	u := currentUser(r)
	if in.Type == "sangria" {
		if _, err := a.requireSupervisor(u, in.Auth); err != nil {
			return nil, err
		}
	}
	_, err := a.db.Exec("INSERT INTO cash_moves(session_id,type,amount,note,user_id,created_at) VALUES(?,?,?,?,?,?)", id, in.Type, in.Amount, in.Note, u.ID, now())
	return nil, err
}

func (a *App) cashClose(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		Counted map[string]int64 `json:"counted"`
		Notes   string           `json:"notes"`
	}
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	id := a.openSessionID(a.db)
	if id == 0 {
		return nil, bad("O caixa já está fechado.")
	}
	s, err := a.cashSummary(id)
	if err != nil {
		return nil, err
	}
	expected := map[string]int64{}
	for k, v := range s.ByMethod {
		expected[k] = v
	}
	expected["dinheiro"] = s.ExpectedCash
	ej, _ := json.Marshal(expected)
	if in.Counted == nil {
		in.Counted = map[string]int64{}
	}
	cj, _ := json.Marshal(in.Counted)
	if _, err := a.db.Exec("UPDATE cash_sessions SET status='fechado', closed_at=?, closed_by=?, counted=?, expected=?, notes=? WHERE id=?",
		now(), currentUser(r).ID, string(cj), string(ej), in.Notes, id); err != nil {
		return nil, err
	}
	return a.cashSummary(id)
}

func (a *App) cashSessions(w http.ResponseWriter, r *http.Request) (any, error) {
	rows, err := a.db.Query(`SELECT cs.id, cs.opened_at, COALESCE(cs.closed_at,''), cs.status, u.name, cs.opening_amount,
		(SELECT COALESCE(SUM(total),0) FROM sales s WHERE s.session_id=cs.id AND s.status='concluida'),
		(SELECT COUNT(*) FROM sales s WHERE s.session_id=cs.id AND s.status='concluida'), cs.counted, cs.expected
		FROM cash_sessions cs JOIN users u ON u.id=cs.user_id ORDER BY cs.id DESC LIMIT 200`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, opening, total int64
		var count int
		var openedAt, closedAt, status, user, counted, expected string
		rows.Scan(&id, &openedAt, &closedAt, &status, &user, &opening, &total, &count, &counted, &expected)
		var cm, em map[string]int64
		json.Unmarshal([]byte(counted), &cm)
		json.Unmarshal([]byte(expected), &em)
		var diff int64
		for k := range payMethods {
			diff += cm[k] - em[k]
		}
		out = append(out, map[string]any{"id": id, "opened_at": openedAt, "closed_at": closedAt, "status": status, "user": user,
			"opening_amount": opening, "sales_total": total, "sales_count": count, "difference": diff})
	}
	return out, nil
}

func (a *App) cashSessionReport(w http.ResponseWriter, r *http.Request) (any, error) {
	id := pathID(r)
	u := currentUser(r)
	if roleLevel[u.Role] < roleLevel["gerente"] {
		var owner int64
		a.db.QueryRow("SELECT user_id FROM cash_sessions WHERE id=?", id).Scan(&owner)
		if owner != u.ID {
			return nil, forbidden("Sem permissão para ver este caixa.")
		}
	}
	return a.cashSummary(id)
}

// ---------- Vendas ----------

type SaleIn struct {
	Items []struct {
		VariantID int64   `json:"variant_id"`
		Qty       float64 `json:"qty"`
		UnitPrice *int64  `json:"unit_price"`
	} `json:"items"`
	Discount int64 `json:"discount"`
	Payments []struct {
		Method string `json:"method"`
		Amount int64  `json:"amount"`
	} `json:"payments"`
	CustomerCPF  string          `json:"customer_cpf"`
	CustomerName string          `json:"customer_name"`
	CustomerID   *int64          `json:"customer_id"`
	Installments int             `json:"installments"`
	FirstDue     string          `json:"first_due"`
	Auth         *SupervisorAuth `json:"auth"`
}

func onlyDigits(s string) string {
	var b strings.Builder
	for _, c := range s {
		if c >= '0' && c <= '9' {
			b.WriteRune(c)
		}
	}
	return b.String()
}

func validCPF(c string) bool {
	if len(c) != 11 || strings.Count(c, string(c[0])) == 11 {
		return false
	}
	for _, n := range []int{9, 10} {
		sum := 0
		for i := 0; i < n; i++ {
			sum += int(c[i]-'0') * (n + 1 - i)
		}
		d := (sum * 10) % 11
		if d == 10 {
			d = 0
		}
		if d != int(c[n]-'0') {
			return false
		}
	}
	return true
}

func (a *App) createSale(w http.ResponseWriter, r *http.Request) (any, error) {
	var in SaleIn
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	u := currentUser(r)
	if len(in.Items) == 0 {
		return nil, bad("A venda não tem itens.")
	}
	in.CustomerCPF = onlyDigits(in.CustomerCPF)
	if in.CustomerCPF != "" && !validCPF(in.CustomerCPF) && len(in.CustomerCPF) != 14 {
		return nil, bad("CPF/CNPJ do cliente inválido.")
	}
	sessionID := a.openSessionID(a.db)
	if sessionID == 0 {
		return nil, bad("Abra o caixa antes de vender.")
	}
	allowNeg := a.cfg("estoque_negativo") != "0"
	maxDisc, _ := strconv.ParseFloat(strings.ReplaceAll(a.cfg("desconto_max_caixa"), ",", "."), 64)

	type line struct {
		variantID          int64
		desc, barcode      string
		qty                float64
		price, cost, total int64
		discount           int64
	}
	var lines []line
	var subtotal int64
	needAuth := ""
	for _, it := range in.Items {
		if it.Qty <= 0 {
			return nil, bad("Quantidade inválida.")
		}
		var l line
		var stock float64
		var unit string
		err := a.db.QueryRow(`SELECT v.id, p.name || CASE WHEN v.name<>'' THEN ' - ' || v.name ELSE '' END, COALESCE(v.barcode,''),
			COALESCE(v.price,p.price), COALESCE(v.cost,p.cost), v.stock, p.unit FROM variants v JOIN products p ON p.id=v.product_id WHERE v.id=?`, it.VariantID).
			Scan(&l.variantID, &l.desc, &l.barcode, &l.price, &l.cost, &stock, &unit)
		if err == sql.ErrNoRows {
			return nil, bad("Produto não encontrado na venda.")
		}
		if err != nil {
			return nil, err
		}
		if unit == "UN" && it.Qty != math.Trunc(it.Qty) {
			return nil, bad("Quantidade fracionada não permitida para " + l.desc)
		}
		if it.UnitPrice != nil && *it.UnitPrice != l.price {
			if *it.UnitPrice <= 0 {
				return nil, bad("Preço inválido para " + l.desc)
			}
			if l.price != 0 {
				needAuth = "alteração de preço"
			}
			l.price = *it.UnitPrice
		}
		if l.price <= 0 {
			return nil, bad("Produto sem preço: " + l.desc)
		}
		if !allowNeg && stock < it.Qty {
			return nil, bad(fmt.Sprintf("Estoque insuficiente para %s (disponível: %g)", l.desc, stock))
		}
		l.qty = it.Qty
		l.total = int64(math.Round(float64(l.price) * it.Qty))
		subtotal += l.total
		lines = append(lines, l)
	}
	if in.Discount < 0 || in.Discount >= subtotal {
		if in.Discount != 0 {
			return nil, bad("Desconto inválido.")
		}
	}
	if in.Discount > 0 && float64(in.Discount) > float64(subtotal)*maxDisc/100+0.5 {
		needAuth = "desconto acima do limite"
	}
	if needAuth != "" {
		if _, err := a.requireSupervisor(u, in.Auth); err != nil {
			return nil, err
		}
	}
	total := subtotal - in.Discount
	// rateia o desconto entre os itens (necessário para NFC-e)
	var given int64
	for i := range lines {
		if i == len(lines)-1 {
			lines[i].discount = in.Discount - given
		} else {
			lines[i].discount = int64(math.Floor(float64(in.Discount) * float64(lines[i].total) / float64(subtotal)))
			given += lines[i].discount
		}
	}
	var paid, cash int64
	for _, p := range in.Payments {
		if _, ok := payMethods[p.Method]; !ok {
			return nil, bad("Forma de pagamento inválida.")
		}
		if p.Amount <= 0 {
			return nil, bad("Valor de pagamento inválido.")
		}
		paid += p.Amount
		if p.Method == "dinheiro" {
			cash += p.Amount
		}
	}
	if paid < total {
		return nil, bad("Pagamento menor que o total da venda.")
	}
	change := paid - total
	if change > cash {
		return nil, bad("Troco só pode ser dado em pagamento em dinheiro.")
	}
	var credit int64
	for _, p := range in.Payments {
		if p.Method == "crediario" {
			credit += p.Amount
		}
	}
	var firstDue time.Time
	if credit > 0 {
		if in.CustomerID == nil || *in.CustomerID == 0 {
			return nil, bad("Escolha o cliente para vender no crediário.")
		}
		var limit, open int64
		var active bool
		var cname, ccpf string
		err := a.db.QueryRow(`SELECT name, cpf, active, credit_limit, COALESCE((SELECT SUM(amount-paid) FROM installments WHERE customer_id=customers.id AND status='aberta'),0)
			FROM customers WHERE id=?`, *in.CustomerID).Scan(&cname, &ccpf, &active, &limit, &open)
		if err != nil || !active {
			return nil, bad("Cliente não encontrado ou inativo.")
		}
		if in.Installments <= 0 {
			in.Installments = 1
		}
		if in.Installments > 24 {
			return nil, bad("Máximo de 24 parcelas.")
		}
		firstDue = time.Now().AddDate(0, 1, 0)
		if in.FirstDue != "" {
			d, err := time.Parse("2006-01-02", in.FirstDue)
			if err != nil || d.Format("2006-01-02") < todayISO() {
				return nil, bad("Data do primeiro vencimento inválida.")
			}
			firstDue = d
		}
		if limit > 0 && open+credit > limit && needAuth == "" {
			if _, err := a.requireSupervisor(u, in.Auth); err != nil {
				if ae, ok := err.(apiErr); ok && ae.msg == "AUTORIZACAO" {
					return nil, apiErr{403, "AUTORIZACAO"}
				}
				return nil, err
			}
		}
		if in.CustomerName == "" {
			in.CustomerName = cname
		}
		if in.CustomerCPF == "" {
			in.CustomerCPF = ccpf
		}
	}

	fiscal := "nao_emitida"
	if a.cfg("fiscal_ativo") == "1" {
		fiscal = "pendente"
	}
	tx, err := a.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var custID any
	if in.CustomerID != nil && *in.CustomerID != 0 {
		custID = *in.CustomerID
	}
	res, err := tx.Exec(`INSERT INTO sales(session_id,user_id,created_at,subtotal,discount,total,customer_cpf,customer_name,fiscal_status,customer_id) VALUES(?,?,?,?,?,?,?,?,?,?)`,
		sessionID, u.ID, now(), subtotal, in.Discount, total, in.CustomerCPF, strings.TrimSpace(in.CustomerName), fiscal, custID)
	if err != nil {
		return nil, err
	}
	saleID, _ := res.LastInsertId()
	for _, l := range lines {
		if _, err := tx.Exec(`INSERT INTO sale_items(sale_id,variant_id,description,barcode,qty,unit_price,discount,total,unit_cost) VALUES(?,?,?,?,?,?,?,?,?)`,
			saleID, l.variantID, l.desc, l.barcode, l.qty, l.price, l.discount, l.total-l.discount, l.cost); err != nil {
			return nil, err
		}
		cost := l.cost
		if err := applyStock(tx, l.variantID, "venda", -l.qty, false, &cost, fmt.Sprintf("Venda %d", saleID), u.ID, &saleID); err != nil {
			return nil, err
		}
	}
	remainingChange := change
	for _, p := range in.Payments {
		ch := int64(0)
		if p.Method == "dinheiro" && remainingChange > 0 {
			ch = min(remainingChange, p.Amount)
			remainingChange -= ch
		}
		if _, err := tx.Exec("INSERT INTO sale_payments(sale_id,method,amount,change_amount) VALUES(?,?,?,?)", saleID, p.Method, p.Amount, ch); err != nil {
			return nil, err
		}
	}
	if credit > 0 {
		n := int64(in.Installments)
		each := credit / n
		for k := int64(0); k < n; k++ {
			amt := each
			if k == 0 {
				amt += credit - each*n // centavos que sobram vão na 1ª parcela
			}
			due := firstDue.AddDate(0, int(k), 0).Format("2006-01-02")
			if _, err := tx.Exec("INSERT INTO installments(sale_id,customer_id,number,count,due_date,amount) VALUES(?,?,?,?,?,?)",
				saleID, *in.CustomerID, k+1, n, due, amt); err != nil {
				return nil, err
			}
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return a.getSale(saleID)
}

func (a *App) getSale(id int64) (map[string]any, error) {
	var (
		sessionID                                         sql.NullInt64
		createdAt, cpf, cname, status, user, fiscalStatus string
		canceledAt, canceledBy                            sql.NullString
		reason, fkey, fmsg                                string
		fnum                                              sql.NullInt64
		subtotal, discount, total                         int64
	)
	err := a.db.QueryRow(`SELECT s.session_id,s.created_at,s.subtotal,s.discount,s.total,s.customer_cpf,s.customer_name,s.status,u.name,
		s.canceled_at,cu.name,s.cancel_reason,s.fiscal_status,s.fiscal_number,s.fiscal_key,s.fiscal_msg
		FROM sales s JOIN users u ON u.id=s.user_id LEFT JOIN users cu ON cu.id=s.canceled_by WHERE s.id=?`, id).
		Scan(&sessionID, &createdAt, &subtotal, &discount, &total, &cpf, &cname, &status, &user, &canceledAt, &canceledBy, &reason, &fiscalStatus, &fnum, &fkey, &fmsg)
	if err == sql.ErrNoRows {
		return nil, notFound("Venda não encontrada.")
	}
	if err != nil {
		return nil, err
	}
	items := []map[string]any{}
	rows, err := a.db.Query("SELECT variant_id,description,barcode,qty,unit_price,discount,total FROM sale_items WHERE sale_id=? ORDER BY id", id)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var vid, up, disc, tot int64
		var desc, bc string
		var qty float64
		rows.Scan(&vid, &desc, &bc, &qty, &up, &disc, &tot)
		items = append(items, map[string]any{"variant_id": vid, "description": desc, "barcode": bc, "qty": qty, "unit_price": up, "discount": disc, "total": tot})
	}
	rows.Close()
	pays := []map[string]any{}
	rows, err = a.db.Query("SELECT method,amount,change_amount FROM sale_payments WHERE sale_id=? ORDER BY id", id)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var m string
		var amt, ch int64
		rows.Scan(&m, &amt, &ch)
		pays = append(pays, map[string]any{"method": m, "label": payMethods[m], "amount": amt, "change": ch})
	}
	rows.Close()
	insts := []map[string]any{}
	rows, err = a.db.Query("SELECT number,count,due_date,amount,paid,status FROM installments WHERE sale_id=? ORDER BY number", id)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var n, c int
		var due, st string
		var amt, pd int64
		rows.Scan(&n, &c, &due, &amt, &pd, &st)
		insts = append(insts, map[string]any{"number": n, "count": c, "due_date": due, "amount": amt, "paid": pd, "status": st})
	}
	rows.Close()
	var customerID sql.NullInt64
	var customerPhone, customerAddr string
	a.db.QueryRow("SELECT s.customer_id, COALESCE(c.phone,''), COALESCE(c.address,'') FROM sales s LEFT JOIN customers c ON c.id=s.customer_id WHERE s.id=?", id).Scan(&customerID, &customerPhone, &customerAddr)
	return map[string]any{"id": id, "session_id": sessionID.Int64, "installments": insts, "customer_id": customerID.Int64, "customer_phone": customerPhone, "customer_address": customerAddr, "created_at": createdAt, "subtotal": subtotal, "discount": discount, "total": total,
		"customer_cpf": cpf, "customer_name": cname, "status": status, "user": user, "canceled_at": canceledAt.String, "canceled_by": canceledBy.String,
		"cancel_reason": reason, "fiscal_status": fiscalStatus, "fiscal_number": fnum.Int64, "fiscal_key": fkey, "fiscal_msg": fmsg,
		"items": items, "payments": pays}, nil
}

func (a *App) getSaleH(w http.ResponseWriter, r *http.Request) (any, error) {
	return a.getSale(pathID(r))
}

func (a *App) listSales(w http.ResponseWriter, r *http.Request) (any, error) {
	q := r.URL.Query()
	where := "1=1"
	var args []any
	u := currentUser(r)
	if roleLevel[u.Role] < roleLevel["gerente"] {
		// caixa vê apenas as vendas do caixa aberto
		where += " AND s.session_id=?"
		args = append(args, a.openSessionID(a.db))
	}
	if v := q.Get("from"); v != "" {
		where += " AND s.created_at >= ?"
		args = append(args, v+" 00:00:00")
	}
	if v := q.Get("to"); v != "" {
		where += " AND s.created_at <= ?"
		args = append(args, v+" 23:59:59")
	}
	if v := q.Get("status"); v != "" {
		where += " AND s.status=?"
		args = append(args, v)
	}
	if v := q.Get("session_id"); v != "" {
		where += " AND s.session_id=?"
		args = append(args, v)
	}
	if v := strings.TrimSpace(q.Get("id")); v != "" {
		where += " AND s.id=?"
		args = append(args, v)
	}
	rows, err := a.db.Query(`SELECT s.id,s.created_at,s.total,s.status,u.name,s.fiscal_status,
		(SELECT GROUP_CONCAT(DISTINCT method) FROM sale_payments p WHERE p.sale_id=s.id),
		(SELECT COUNT(*) FROM sale_items i WHERE i.sale_id=s.id)
		FROM sales s JOIN users u ON u.id=s.user_id WHERE `+where+` ORDER BY s.id DESC LIMIT 1000`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, total int64
		var items int
		var at, st, un, fs string
		var methods sql.NullString
		rows.Scan(&id, &at, &total, &st, &un, &fs, &methods, &items)
		out = append(out, map[string]any{"id": id, "created_at": at, "total": total, "status": st, "user": un, "fiscal_status": fs, "methods": methods.String, "items": items})
	}
	return out, nil
}

func (a *App) cancelSale(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		Reason string          `json:"reason"`
		Auth   *SupervisorAuth `json:"auth"`
	}
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if strings.TrimSpace(in.Reason) == "" {
		return nil, bad("Informe o motivo do cancelamento.")
	}
	sup, err := a.requireSupervisor(currentUser(r), in.Auth)
	if err != nil {
		return nil, err
	}
	id := pathID(r)
	tx, err := a.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	var status, fiscal string
	if err := tx.QueryRow("SELECT status, fiscal_status FROM sales WHERE id=?", id).Scan(&status, &fiscal); err != nil {
		return nil, notFound("Venda não encontrada.")
	}
	if status == "cancelada" {
		return nil, bad("Essa venda já está cancelada.")
	}
	if fiscal == "autorizada" {
		return nil, bad("Esta venda tem NFC-e autorizada: o cancelamento precisa ser feito pelo módulo fiscal.")
	}
	var paidInst int64
	tx.QueryRow("SELECT COALESCE(SUM(paid),0) FROM installments WHERE sale_id=?", id).Scan(&paidInst)
	if paidInst > 0 {
		return nil, bad("Esta venda no crediário já tem parcelas pagas. Não é possível cancelar.")
	}
	if _, err := tx.Exec("UPDATE installments SET status='cancelada' WHERE sale_id=?", id); err != nil {
		return nil, err
	}
	rows, err := tx.Query("SELECT variant_id, qty, unit_cost FROM sale_items WHERE sale_id=?", id)
	if err != nil {
		return nil, err
	}
	type it struct {
		vid  int64
		qty  float64
		cost int64
	}
	var its []it
	for rows.Next() {
		var x it
		rows.Scan(&x.vid, &x.qty, &x.cost)
		its = append(its, x)
	}
	rows.Close()
	for _, x := range its {
		c := x.cost
		if err := applyStock(tx, x.vid, "cancelamento", x.qty, false, &c, fmt.Sprintf("Cancelamento venda %d", id), sup.ID, &id); err != nil {
			return nil, err
		}
	}
	if _, err := tx.Exec("UPDATE sales SET status='cancelada', canceled_at=?, canceled_by=?, cancel_reason=? WHERE id=?", now(), sup.ID, in.Reason, id); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return a.getSale(id)
}

// ---------- Relatórios ----------

func dateRange(r *http.Request) (string, string) {
	from, to := r.URL.Query().Get("from"), r.URL.Query().Get("to")
	today := time.Now().Format("2006-01-02")
	if from == "" {
		from = today
	}
	if to == "" {
		to = today
	}
	return from + " 00:00:00", to + " 23:59:59"
}

func (a *App) reportSummary(w http.ResponseWriter, r *http.Request) (any, error) {
	from, to := dateRange(r)
	res := map[string]any{}
	var count, canceled int
	var gross, disc, total, cost int64
	a.db.QueryRow(`SELECT COUNT(*), COALESCE(SUM(subtotal),0), COALESCE(SUM(discount),0), COALESCE(SUM(total),0) FROM sales
		WHERE status='concluida' AND created_at BETWEEN ? AND ?`, from, to).Scan(&count, &gross, &disc, &total)
	a.db.QueryRow(`SELECT COUNT(*) FROM sales WHERE status='cancelada' AND created_at BETWEEN ? AND ?`, from, to).Scan(&canceled)
	a.db.QueryRow(`SELECT COALESCE(SUM(CAST(ROUND(i.unit_cost*i.qty) AS INTEGER)),0) FROM sale_items i JOIN sales s ON s.id=i.sale_id
		WHERE s.status='concluida' AND s.created_at BETWEEN ? AND ?`, from, to).Scan(&cost)
	avg := int64(0)
	if count > 0 {
		avg = total / int64(count)
	}
	res["totals"] = map[string]any{"count": count, "gross": gross, "discount": disc, "total": total, "cost": cost, "profit": total - cost, "avg_ticket": avg, "canceled": canceled}

	q := func(query string, scan func(*sql.Rows) map[string]any) []map[string]any {
		out := []map[string]any{}
		rows, err := a.db.Query(query, from, to)
		if err != nil {
			return out
		}
		defer rows.Close()
		for rows.Next() {
			out = append(out, scan(rows))
		}
		return out
	}
	res["by_method"] = q(`SELECT p.method, SUM(p.amount-p.change_amount), COUNT(DISTINCT s.id) FROM sale_payments p JOIN sales s ON s.id=p.sale_id
		WHERE s.status='concluida' AND s.created_at BETWEEN ? AND ? GROUP BY p.method ORDER BY 2 DESC`, func(rows *sql.Rows) map[string]any {
		var m string
		var v int64
		var n int
		rows.Scan(&m, &v, &n)
		return map[string]any{"method": m, "label": payMethods[m], "total": v, "count": n}
	})
	res["by_day"] = q(`SELECT substr(created_at,1,10), COUNT(*), SUM(total) FROM sales WHERE status='concluida' AND created_at BETWEEN ? AND ?
		GROUP BY 1 ORDER BY 1`, func(rows *sql.Rows) map[string]any {
		var d string
		var n int
		var v int64
		rows.Scan(&d, &n, &v)
		return map[string]any{"day": d, "count": n, "total": v}
	})
	res["by_hour"] = q(`SELECT substr(created_at,12,2), COUNT(*), SUM(total) FROM sales WHERE status='concluida' AND created_at BETWEEN ? AND ?
		GROUP BY 1 ORDER BY 1`, func(rows *sql.Rows) map[string]any {
		var h string
		var n int
		var v int64
		rows.Scan(&h, &n, &v)
		return map[string]any{"hour": h, "count": n, "total": v}
	})
	res["top_products"] = q(`SELECT i.description, SUM(i.qty), SUM(i.total), SUM(i.total) - SUM(CAST(ROUND(i.unit_cost*i.qty) AS INTEGER))
		FROM sale_items i JOIN sales s ON s.id=i.sale_id WHERE s.status='concluida' AND s.created_at BETWEEN ? AND ?
		GROUP BY i.variant_id ORDER BY 3 DESC LIMIT 30`, func(rows *sql.Rows) map[string]any {
		var d string
		var qty float64
		var v, p int64
		rows.Scan(&d, &qty, &v, &p)
		return map[string]any{"description": d, "qty": qty, "total": v, "profit": p}
	})
	res["by_category"] = q(`SELECT COALESCE(c.name,'Sem categoria'), SUM(i.qty), SUM(i.total)
		FROM sale_items i JOIN sales s ON s.id=i.sale_id JOIN variants v ON v.id=i.variant_id JOIN products p ON p.id=v.product_id
		LEFT JOIN categories c ON c.id=p.category_id WHERE s.status='concluida' AND s.created_at BETWEEN ? AND ?
		GROUP BY 1 ORDER BY 3 DESC`, func(rows *sql.Rows) map[string]any {
		var d string
		var qty float64
		var v int64
		rows.Scan(&d, &qty, &v)
		return map[string]any{"category": d, "qty": qty, "total": v}
	})
	res["by_user"] = q(`SELECT u.name, COUNT(*), SUM(s.total) FROM sales s JOIN users u ON u.id=s.user_id
		WHERE s.status='concluida' AND s.created_at BETWEEN ? AND ? GROUP BY u.id ORDER BY 3 DESC`, func(rows *sql.Rows) map[string]any {
		var n string
		var c int
		var v int64
		rows.Scan(&n, &c, &v)
		return map[string]any{"user": n, "count": c, "total": v}
	})
	return res, nil
}

func (a *App) reportStock(w http.ResponseWriter, r *http.Request) (any, error) {
	var items int
	var units float64
	var costVal, priceVal float64
	a.db.QueryRow(`SELECT COUNT(*), COALESCE(SUM(CASE WHEN v.stock>0 THEN v.stock ELSE 0 END),0),
		COALESCE(SUM(CASE WHEN v.stock>0 THEN v.stock*COALESCE(v.cost,p.cost) ELSE 0 END),0),
		COALESCE(SUM(CASE WHEN v.stock>0 THEN v.stock*COALESCE(v.price,p.price) ELSE 0 END),0)
		FROM variants v JOIN products p ON p.id=v.product_id WHERE v.active=1 AND p.active=1`).Scan(&items, &units, &costVal, &priceVal)
	low := []map[string]any{}
	rows, err := a.db.Query(`SELECT v.id, p.id, p.name || CASE WHEN v.name<>'' THEN ' - ' || v.name ELSE '' END, COALESCE(v.barcode,''), v.stock, v.min_stock
		FROM variants v JOIN products p ON p.id=v.product_id WHERE v.active=1 AND p.active=1 AND v.stock <= v.min_stock ORDER BY p.name LIMIT 500`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var vid, pid int64
		var d, bc string
		var st, mn float64
		rows.Scan(&vid, &pid, &d, &bc, &st, &mn)
		low = append(low, map[string]any{"variant_id": vid, "product_id": pid, "description": d, "barcode": bc, "stock": st, "min_stock": mn})
	}
	return map[string]any{"items": items, "units": units, "cost_value": int64(math.Round(costVal)), "price_value": int64(math.Round(priceVal)), "low": low}, nil
}

// ---------- Backup ----------

func (a *App) downloadBackup(w http.ResponseWriter, r *http.Request) (any, error) {
	name := "loja-manual-" + time.Now().Format("2006-01-02-150405") + ".db"
	path, err := a.backupNow(name)
	if err != nil {
		return nil, err
	}
	w.Header().Set("Content-Disposition", `attachment; filename="`+name+`"`)
	w.Header().Set("Content-Type", "application/octet-stream")
	http.ServeFile(w, r, path)
	return nil, errHandled
}

func (a *App) listBackups(w http.ResponseWriter, r *http.Request) (any, error) {
	dir := filepath.Join(a.dataDir, "backups")
	entries, _ := os.ReadDir(dir)
	out := []map[string]any{}
	for _, e := range entries {
		info, err := e.Info()
		if err != nil {
			continue
		}
		out = append(out, map[string]any{"name": e.Name(), "size": info.Size(), "modified": info.ModTime().Format(tsFmt)})
	}
	sort.Slice(out, func(i, j int) bool { return out[i]["modified"].(string) > out[j]["modified"].(string) })
	return map[string]any{"dir": dir, "files": out}, nil
}

var _ = errors.New

func (a *App) listDrives(w http.ResponseWriter, r *http.Request) (any, error) {
	return removableDrives(), nil
}

// backupTo grava uma cópia do banco numa pasta escolhida (pen drive, por exemplo).
func (a *App) backupTo(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		Dir string `json:"dir"`
	}
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	dir := strings.TrimSpace(in.Dir)
	if dir == "" {
		return nil, bad("Escolha o pen drive ou a pasta.")
	}
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		return nil, bad("Pasta ou pen drive não encontrado: " + dir)
	}
	name := "loja-" + time.Now().Format("2006-01-02-150405") + ".db"
	tmp, err := a.backupNow("tmp-" + name)
	if err != nil {
		return nil, err
	}
	defer os.Remove(tmp)
	dstDir := filepath.Join(dir, "LojaVarejo-backups")
	if err := os.MkdirAll(dstDir, 0o755); err != nil {
		return nil, bad("Não consegui gravar no pen drive: " + err.Error())
	}
	dst := filepath.Join(dstDir, name)
	if err := copyFile(tmp, dst); err != nil {
		return nil, bad("Não consegui gravar no pen drive: " + err.Error())
	}
	return map[string]string{"path": dst}, nil
}
