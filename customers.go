package main

// Crediário: clientes, parcelas e recebimentos.

import (
	"database/sql"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"
)

type Customer struct {
	ID          int64  `json:"id"`
	Name        string `json:"name"`
	CPF         string `json:"cpf"`
	Phone       string `json:"phone"`
	Address     string `json:"address"`
	CreditLimit int64  `json:"credit_limit"`
	Notes       string `json:"notes"`
	Active      bool   `json:"active"`
	Open        int64  `json:"open"`
	Overdue     int64  `json:"overdue"`
	NextDue     string `json:"next_due"`
}

const customerSQL = `SELECT c.id,c.name,c.cpf,c.phone,c.address,c.credit_limit,c.notes,c.active,
	COALESCE((SELECT SUM(amount-paid) FROM installments i WHERE i.customer_id=c.id AND i.status='aberta'),0),
	COALESCE((SELECT SUM(amount-paid) FROM installments i WHERE i.customer_id=c.id AND i.status='aberta' AND i.due_date < ?),0),
	COALESCE((SELECT MIN(due_date) FROM installments i WHERE i.customer_id=c.id AND i.status='aberta'),'')
	FROM customers c `

func todayISO() string { return time.Now().Format("2006-01-02") }

func scanCustomer(sc interface{ Scan(...any) error }) (Customer, error) {
	var c Customer
	err := sc.Scan(&c.ID, &c.Name, &c.CPF, &c.Phone, &c.Address, &c.CreditLimit, &c.Notes, &c.Active, &c.Open, &c.Overdue, &c.NextDue)
	return c, err
}

func (a *App) listCustomers(w http.ResponseWriter, r *http.Request) (any, error) {
	q := r.URL.Query()
	where := "WHERE c.active=1"
	args := []any{todayISO()}
	if q.Get("inactive") == "1" {
		where = "WHERE 1=1"
	}
	for _, t := range strings.Fields(q.Get("q")) {
		where += " AND (c.name LIKE ? OR c.cpf LIKE ? OR c.phone LIKE ?)"
		like := "%" + t + "%"
		args = append(args, like, like, like)
	}
	if q.Get("debt") == "1" {
		where += " AND EXISTS(SELECT 1 FROM installments i WHERE i.customer_id=c.id AND i.status='aberta')"
	}
	if q.Get("overdue") == "1" {
		where += " AND EXISTS(SELECT 1 FROM installments i WHERE i.customer_id=c.id AND i.status='aberta' AND i.due_date < ?)"
		args = append(args, todayISO())
	}
	rows, err := a.db.Query(customerSQL+where+" ORDER BY c.name LIMIT 500", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Customer{}
	for rows.Next() {
		c, err := scanCustomer(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, nil
}

func (a *App) getCustomer(id int64) (map[string]any, error) {
	c, err := scanCustomer(a.db.QueryRow(customerSQL+"WHERE c.id=?", todayISO(), id))
	if err == sql.ErrNoRows {
		return nil, notFound("Cliente não encontrado.")
	}
	if err != nil {
		return nil, err
	}
	insts := []map[string]any{}
	rows, err := a.db.Query(`SELECT id,sale_id,number,count,due_date,amount,paid,status,COALESCE(paid_at,'') FROM installments
		WHERE customer_id=? ORDER BY CASE status WHEN 'aberta' THEN 0 ELSE 1 END, due_date, id LIMIT 300`, id)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var iid, sid, amount, paid int64
		var n, cnt int
		var due, st, paidAt string
		rows.Scan(&iid, &sid, &n, &cnt, &due, &amount, &paid, &st, &paidAt)
		insts = append(insts, map[string]any{"id": iid, "sale_id": sid, "number": n, "count": cnt, "due_date": due, "amount": amount,
			"paid": paid, "status": st, "paid_at": paidAt, "overdue": st == "aberta" && due < todayISO()})
	}
	rows.Close()
	pays := []map[string]any{}
	rows, err = a.db.Query(`SELECT p.receipt_no, MIN(p.created_at), SUM(p.amount), p.method, COALESCE(u.name,'') FROM installment_payments p
		LEFT JOIN users u ON u.id=p.user_id WHERE p.customer_id=? GROUP BY p.receipt_no ORDER BY p.receipt_no DESC LIMIT 100`, id)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var no, amt int64
		var at, m, un string
		rows.Scan(&no, &at, &amt, &m, &un)
		pays = append(pays, map[string]any{"receipt_no": no, "created_at": at, "amount": amt, "method": m, "user": un})
	}
	rows.Close()
	return map[string]any{"customer": c, "installments": insts, "payments": pays}, nil
}

func (a *App) getCustomerH(w http.ResponseWriter, r *http.Request) (any, error) {
	return a.getCustomer(pathID(r))
}

func (a *App) saveCustomer(w http.ResponseWriter, r *http.Request) (any, error) {
	var c Customer
	if err := decode(r, &c); err != nil {
		return nil, err
	}
	c.Name = strings.TrimSpace(c.Name)
	if c.Name == "" {
		return nil, bad("Informe o nome do cliente.")
	}
	c.CPF = onlyDigits(c.CPF)
	if c.CPF != "" && !validCPF(c.CPF) && len(c.CPF) != 14 {
		return nil, bad("CPF inválido.")
	}
	if c.CreditLimit < 0 {
		return nil, bad("Limite inválido.")
	}
	u := currentUser(r)
	id := pathID(r)
	if c.CPF != "" {
		var other int64
		a.db.QueryRow("SELECT id FROM customers WHERE cpf=? AND id<>?", c.CPF, id).Scan(&other)
		if other != 0 {
			return nil, bad("Já existe um cliente com esse CPF.")
		}
	}
	if id == 0 {
		if roleLevel[u.Role] < roleLevel["gerente"] {
			c.CreditLimit = 0 // limite só o gerente define
		}
		res, err := a.db.Exec("INSERT INTO customers(name,cpf,phone,address,credit_limit,notes,created_at) VALUES(?,?,?,?,?,?,?)",
			c.Name, c.CPF, strings.TrimSpace(c.Phone), strings.TrimSpace(c.Address), c.CreditLimit, c.Notes, now())
		if err != nil {
			return nil, err
		}
		id, _ = res.LastInsertId()
	} else {
		if roleLevel[u.Role] < roleLevel["gerente"] {
			return nil, forbidden("Só o gerente pode alterar o cadastro do cliente.")
		}
		if _, err := a.db.Exec("UPDATE customers SET name=?,cpf=?,phone=?,address=?,credit_limit=?,notes=?,active=? WHERE id=?",
			c.Name, c.CPF, strings.TrimSpace(c.Phone), strings.TrimSpace(c.Address), c.CreditLimit, c.Notes, c.Active, id); err != nil {
			return nil, err
		}
	}
	return a.getCustomer(id)
}

// receive registra um pagamento do cliente, quitando as parcelas mais antigas primeiro
// (ou as parcelas escolhidas).
func (a *App) receive(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		Amount         int64   `json:"amount"`
		Method         string  `json:"method"`
		InstallmentIDs []int64 `json:"installment_ids"`
	}
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if in.Amount <= 0 {
		return nil, bad("Informe o valor recebido.")
	}
	if _, ok := payMethods[in.Method]; !ok || in.Method == "crediario" {
		return nil, bad("Forma de pagamento inválida.")
	}
	sessionID := a.openSessionID(a.db)
	if sessionID == 0 {
		return nil, bad("Abra o caixa antes de receber.")
	}
	custID := pathID(r)
	u := currentUser(r)
	tx, err := a.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	where := "customer_id=? AND status='aberta'"
	args := []any{custID}
	if len(in.InstallmentIDs) > 0 {
		ph := strings.TrimSuffix(strings.Repeat("?,", len(in.InstallmentIDs)), ",")
		where += " AND id IN (" + ph + ")"
		for _, id := range in.InstallmentIDs {
			args = append(args, id)
		}
	}
	rows, err := tx.Query("SELECT id, amount-paid FROM installments WHERE "+where+" ORDER BY due_date, id", args...)
	if err != nil {
		return nil, err
	}
	type inst struct{ id, due int64 }
	var list []inst
	var total int64
	for rows.Next() {
		var x inst
		rows.Scan(&x.id, &x.due)
		list = append(list, x)
		total += x.due
	}
	rows.Close()
	if len(list) == 0 {
		return nil, bad("Este cliente não tem parcelas em aberto.")
	}
	if in.Amount > total {
		return nil, bad("Valor maior que o saldo devedor (" + fmtMoney(total) + ").")
	}
	var receipt int64
	tx.QueryRow("SELECT COALESCE(MAX(receipt_no),0)+1 FROM installment_payments").Scan(&receipt)
	ts := now()
	rest := in.Amount
	for _, x := range list {
		if rest <= 0 {
			break
		}
		pay := min(rest, x.due)
		rest -= pay
		if _, err := tx.Exec("UPDATE installments SET paid=paid+?, status=CASE WHEN paid+?>=amount THEN 'paga' ELSE status END, paid_at=CASE WHEN paid+?>=amount THEN ? ELSE paid_at END WHERE id=?",
			pay, pay, pay, ts, x.id); err != nil {
			return nil, err
		}
		if _, err := tx.Exec("INSERT INTO installment_payments(customer_id,installment_id,amount,method,session_id,user_id,receipt_no,created_at) VALUES(?,?,?,?,?,?,?,?)",
			custID, x.id, pay, in.Method, sessionID, u.ID, receipt, ts); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	data, err := a.getCustomer(custID)
	if err != nil {
		return nil, err
	}
	data["receipt"] = map[string]any{"receipt_no": receipt, "amount": in.Amount, "method": in.Method, "created_at": ts, "user": u.Name, "balance": total - in.Amount}
	return data, nil
}

func fmtMoney(c int64) string {
	neg := c < 0
	if neg {
		c = -c
	}
	digits := strconv.FormatInt(c/100, 10)
	var b strings.Builder
	for i, ch := range digits {
		if i > 0 && (len(digits)-i)%3 == 0 {
			b.WriteByte('.')
		}
		b.WriteRune(ch)
	}
	out := fmt.Sprintf("R$ %s,%02d", b.String(), c%100)
	if neg {
		out = "-" + out
	}
	return out
}

// Lista de parcelas a receber (para o relatório de crediário).
func (a *App) listReceivables(w http.ResponseWriter, r *http.Request) (any, error) {
	q := r.URL.Query()
	where := "i.status='aberta'"
	args := []any{}
	if q.Get("overdue") == "1" {
		where += " AND i.due_date < ?"
		args = append(args, todayISO())
	}
	if v := q.Get("to"); v != "" {
		where += " AND i.due_date <= ?"
		args = append(args, v)
	}
	rows, err := a.db.Query(`SELECT i.id,i.customer_id,c.name,c.phone,i.sale_id,i.number,i.count,i.due_date,i.amount-i.paid
		FROM installments i JOIN customers c ON c.id=i.customer_id WHERE `+where+` ORDER BY i.due_date, c.name LIMIT 2000`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []map[string]any{}
	var total, overdue int64
	t := todayISO()
	for rows.Next() {
		var id, cid, sid, due int64
		var n, cnt int
		var name, phone, date string
		rows.Scan(&id, &cid, &name, &phone, &sid, &n, &cnt, &date, &due)
		total += due
		if date < t {
			overdue += due
		}
		out = append(out, map[string]any{"id": id, "customer_id": cid, "customer": name, "phone": phone, "sale_id": sid, "number": n, "count": cnt, "due_date": date, "due": due, "overdue": date < t})
	}
	return map[string]any{"items": out, "total": total, "overdue": overdue}, nil
}
