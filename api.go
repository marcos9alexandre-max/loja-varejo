package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"golang.org/x/crypto/bcrypt"
)

type User struct {
	ID         int64  `json:"id"`
	Name       string `json:"name"`
	Login      string `json:"login"`
	Role       string `json:"role"`
	Active     bool   `json:"active"`
	MustChange bool   `json:"must_change"`
}

type ctxKey int

const userKey ctxKey = 1

type apiErr struct {
	code int
	msg  string
}

func (e apiErr) Error() string { return e.msg }

func bad(msg string) error       { return apiErr{400, msg} }
func forbidden(msg string) error { return apiErr{403, msg} }
func notFound(msg string) error  { return apiErr{404, msg} }

type handler func(w http.ResponseWriter, r *http.Request) (any, error)

var roleLevel = map[string]int{"caixa": 1, "gerente": 2, "admin": 3}

// wrap converte retorno/erro em JSON e aplica autenticação e nível de acesso mínimo.
func (a *App) wrap(minRole string, h handler) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if minRole != "" {
			u := a.userFromRequest(r)
			if u == nil {
				writeJSON(w, 401, map[string]string{"error": "Sessão expirada. Entre novamente."})
				return
			}
			if roleLevel[u.Role] < roleLevel[minRole] {
				writeJSON(w, 403, map[string]string{"error": "Seu usuário não tem permissão para esta ação."})
				return
			}
			r = r.WithContext(context.WithValue(r.Context(), userKey, u))
		}
		res, err := h(w, r)
		if err == errHandled {
			return
		}
		if err != nil {
			var ae apiErr
			if errors.As(err, &ae) {
				writeJSON(w, ae.code, map[string]string{"error": ae.msg})
				return
			}
			msg := err.Error()
			if strings.Contains(msg, "UNIQUE constraint failed: variants.barcode") {
				writeJSON(w, 400, map[string]string{"error": "Código de barras já cadastrado em outro produto."})
				return
			}
			if strings.Contains(msg, "UNIQUE constraint failed") {
				writeJSON(w, 400, map[string]string{"error": "Já existe um registro com esse nome."})
				return
			}
			writeJSON(w, 500, map[string]string{"error": "Erro interno: " + msg})
			return
		}
		if res == nil {
			res = map[string]bool{"ok": true}
		}
		writeJSON(w, 200, res)
	}
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func decode(r *http.Request, v any) error {
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		return bad("Dados inválidos: " + err.Error())
	}
	return nil
}

func currentUser(r *http.Request) *User {
	u, _ := r.Context().Value(userKey).(*User)
	return u
}

func pathID(r *http.Request) int64 {
	id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	return id
}

func (a *App) userFromRequest(r *http.Request) *User {
	c, err := r.Cookie("loja_sessao")
	if err != nil {
		return nil
	}
	u := &User{}
	err = a.db.QueryRow(`SELECT u.id,u.name,u.login,u.role,u.active,u.must_change FROM sessions s JOIN users u ON u.id=s.user_id
		WHERE s.token=? AND u.active=1`, c.Value).Scan(&u.ID, &u.Name, &u.Login, &u.Role, &u.Active, &u.MustChange)
	if err != nil {
		return nil
	}
	return u
}

func newToken() string {
	b := make([]byte, 24)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// checkCredentials valida login/senha e devolve o usuário.
func (a *App) checkCredentials(login, pass string) (*User, error) {
	u := &User{}
	var hash string
	err := a.db.QueryRow("SELECT id,name,login,role,active,must_change,pass_hash FROM users WHERE login=?", strings.TrimSpace(login)).
		Scan(&u.ID, &u.Name, &u.Login, &u.Role, &u.Active, &u.MustChange, &hash)
	if err == sql.ErrNoRows || (err == nil && bcrypt.CompareHashAndPassword([]byte(hash), []byte(pass)) != nil) {
		return nil, apiErr{401, "Usuário ou senha incorretos."}
	}
	if err != nil {
		return nil, err
	}
	if !u.Active {
		return nil, apiErr{401, "Usuário desativado."}
	}
	return u, nil
}

// Autorização de supervisor (gerente/admin) para ações restritas feitas no caixa.
type SupervisorAuth struct {
	Login    string `json:"login"`
	Password string `json:"password"`
}

func (a *App) requireSupervisor(u *User, auth *SupervisorAuth) (*User, error) {
	if roleLevel[u.Role] >= roleLevel["gerente"] {
		return u, nil
	}
	if auth == nil || auth.Login == "" {
		return nil, apiErr{403, "AUTORIZACAO"}
	}
	s, err := a.checkCredentials(auth.Login, auth.Password)
	if err != nil {
		return nil, apiErr{403, "Autorização inválida: " + err.Error()}
	}
	if roleLevel[s.Role] < roleLevel["gerente"] {
		return nil, apiErr{403, "Autorização precisa ser de um gerente ou administrador."}
	}
	return s, nil
}

func (a *App) routes(m *http.ServeMux) {
	m.HandleFunc("POST /api/login", a.wrap("", a.login))
	m.HandleFunc("POST /api/logout", a.wrap("", a.logout))
	m.HandleFunc("GET /api/me", a.wrap("caixa", func(w http.ResponseWriter, r *http.Request) (any, error) { return currentUser(r), nil }))
	m.HandleFunc("POST /api/me/password", a.wrap("caixa", a.changeOwnPassword))
	m.HandleFunc("GET /api/info", a.wrap("caixa", a.info))

	m.HandleFunc("GET /api/users", a.wrap("admin", a.listUsers))
	m.HandleFunc("POST /api/users", a.wrap("admin", a.saveUser))
	m.HandleFunc("PUT /api/users/{id}", a.wrap("admin", a.saveUser))

	m.HandleFunc("GET /api/config", a.wrap("caixa", a.getConfigH))
	m.HandleFunc("PUT /api/config", a.wrap("admin", a.putConfig))

	m.HandleFunc("GET /api/categories", a.wrap("caixa", a.listCategories))
	m.HandleFunc("POST /api/categories", a.wrap("gerente", a.createCategory))
	m.HandleFunc("PUT /api/categories/{id}", a.wrap("gerente", a.renameCategory))
	m.HandleFunc("DELETE /api/categories/{id}", a.wrap("gerente", a.deleteCategory))

	m.HandleFunc("GET /api/products", a.wrap("caixa", a.listProducts))
	m.HandleFunc("GET /api/products/{id}", a.wrap("caixa", a.getProductH))
	m.HandleFunc("POST /api/products", a.wrap("gerente", a.saveProduct))
	m.HandleFunc("PUT /api/products/{id}", a.wrap("gerente", a.saveProduct))
	m.HandleFunc("POST /api/products/import", a.wrap("gerente", a.importProducts))
	m.HandleFunc("GET /api/lookup", a.wrap("caixa", a.lookup))
	m.HandleFunc("GET /api/search", a.wrap("caixa", a.searchVariants))
	m.HandleFunc("GET /api/next-barcode", a.wrap("gerente", a.nextBarcodeH))

	m.HandleFunc("POST /api/stock/move", a.wrap("gerente", a.stockMove))
	m.HandleFunc("POST /api/stock/entry", a.wrap("gerente", a.stockEntry))
	m.HandleFunc("GET /api/stock/moves", a.wrap("gerente", a.listStockMoves))

	m.HandleFunc("GET /api/cash/current", a.wrap("caixa", a.cashCurrent))
	m.HandleFunc("POST /api/cash/open", a.wrap("caixa", a.cashOpen))
	m.HandleFunc("POST /api/cash/move", a.wrap("caixa", a.cashMove))
	m.HandleFunc("POST /api/cash/close", a.wrap("caixa", a.cashClose))
	m.HandleFunc("GET /api/cash/sessions", a.wrap("gerente", a.cashSessions))
	m.HandleFunc("GET /api/cash/sessions/{id}", a.wrap("caixa", a.cashSessionReport))

	m.HandleFunc("POST /api/sales", a.wrap("caixa", a.createSale))
	m.HandleFunc("GET /api/customers", a.wrap("caixa", a.listCustomers))
	m.HandleFunc("GET /api/customers/{id}", a.wrap("caixa", a.getCustomerH))
	m.HandleFunc("POST /api/customers", a.wrap("caixa", a.saveCustomer))
	m.HandleFunc("PUT /api/customers/{id}", a.wrap("caixa", a.saveCustomer))
	m.HandleFunc("POST /api/customers/{id}/receive", a.wrap("caixa", a.receive))
	m.HandleFunc("GET /api/receivables", a.wrap("gerente", a.listReceivables))
	m.HandleFunc("GET /api/sales", a.wrap("caixa", a.listSales))
	m.HandleFunc("GET /api/sales/{id}", a.wrap("caixa", a.getSaleH))
	m.HandleFunc("POST /api/sales/{id}/cancel", a.wrap("caixa", a.cancelSale))
	m.HandleFunc("POST /api/sales/{id}/nfce", a.wrap("caixa", a.emitNFCe))

	m.HandleFunc("GET /api/reports/summary", a.wrap("gerente", a.reportSummary))
	m.HandleFunc("GET /api/reports/stock", a.wrap("gerente", a.reportStock))
	m.HandleFunc("GET /api/fiscal/check", a.wrap("gerente", a.fiscalCheck))

	m.HandleFunc("GET /api/backup", a.wrap("admin", a.downloadBackup))
	m.HandleFunc("GET /api/backups", a.wrap("admin", a.listBackups))
	m.HandleFunc("GET /api/update", a.wrap("caixa", a.updateStatus))
	m.HandleFunc("POST /api/update/install", a.wrap("gerente", a.updateInstall))
	m.HandleFunc("GET /api/drives", a.wrap("admin", a.listDrives))
	m.HandleFunc("POST /api/backup/to", a.wrap("admin", a.backupTo))
	m.HandleFunc("POST /api/shutdown", a.wrap("admin", func(w http.ResponseWriter, r *http.Request) (any, error) {
		a.shutdown()
		return nil, nil
	}))
}

func (a *App) login(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct{ Login, Password string }
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	u, err := a.checkCredentials(in.Login, in.Password)
	if err != nil {
		return nil, err
	}
	tok := newToken()
	if _, err := a.db.Exec("INSERT INTO sessions(token,user_id,created_at) VALUES(?,?,?)", tok, u.ID, now()); err != nil {
		return nil, err
	}
	http.SetCookie(w, &http.Cookie{Name: "loja_sessao", Value: tok, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode})
	return u, nil
}

func (a *App) logout(w http.ResponseWriter, r *http.Request) (any, error) {
	if c, err := r.Cookie("loja_sessao"); err == nil {
		a.db.Exec("DELETE FROM sessions WHERE token=?", c.Value)
	}
	http.SetCookie(w, &http.Cookie{Name: "loja_sessao", Value: "", Path: "/", MaxAge: -1})
	return nil, nil
}

func (a *App) changeOwnPassword(w http.ResponseWriter, r *http.Request) (any, error) {
	u := currentUser(r)
	var in struct{ Current, New string }
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if _, err := a.checkCredentials(u.Login, in.Current); err != nil {
		return nil, bad("Senha atual incorreta.")
	}
	if len(in.New) < 4 {
		return nil, bad("A nova senha precisa ter pelo menos 4 caracteres.")
	}
	h, _ := bcrypt.GenerateFromPassword([]byte(in.New), bcrypt.DefaultCost)
	_, err := a.db.Exec("UPDATE users SET pass_hash=?, must_change=0 WHERE id=?", string(h), u.ID)
	return nil, err
}

func (a *App) info(w http.ResponseWriter, r *http.Request) (any, error) {
	return map[string]string{"version": Version, "data_dir": a.dataDir}, nil
}

func (a *App) listUsers(w http.ResponseWriter, r *http.Request) (any, error) {
	rows, err := a.db.Query("SELECT id,name,login,role,active,must_change FROM users ORDER BY name")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []User{}
	for rows.Next() {
		var u User
		rows.Scan(&u.ID, &u.Name, &u.Login, &u.Role, &u.Active, &u.MustChange)
		out = append(out, u)
	}
	return out, nil
}

func (a *App) saveUser(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct {
		Name, Login, Role, Password string
		Active                      bool
	}
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	in.Name, in.Login = strings.TrimSpace(in.Name), strings.TrimSpace(in.Login)
	if in.Name == "" || in.Login == "" {
		return nil, bad("Informe nome e login.")
	}
	if _, ok := roleLevel[in.Role]; !ok {
		return nil, bad("Perfil inválido.")
	}
	id := pathID(r)
	if id == 0 {
		if len(in.Password) < 4 {
			return nil, bad("A senha precisa ter pelo menos 4 caracteres.")
		}
		h, _ := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
		res, err := a.db.Exec("INSERT INTO users(name,login,pass_hash,role,active,created_at) VALUES(?,?,?,?,1,?)",
			in.Name, in.Login, string(h), in.Role, now())
		if err != nil {
			return nil, err
		}
		id, _ = res.LastInsertId()
		return map[string]int64{"id": id}, nil
	}
	me := currentUser(r)
	if id == me.ID && (!in.Active || in.Role != "admin") {
		return nil, bad("Você não pode desativar nem rebaixar o seu próprio usuário.")
	}
	if _, err := a.db.Exec("UPDATE users SET name=?,login=?,role=?,active=? WHERE id=?", in.Name, in.Login, in.Role, in.Active, id); err != nil {
		return nil, err
	}
	if in.Password != "" {
		if len(in.Password) < 4 {
			return nil, bad("A senha precisa ter pelo menos 4 caracteres.")
		}
		h, _ := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
		a.db.Exec("UPDATE users SET pass_hash=?, must_change=1 WHERE id=?", string(h), id)
	}
	if !in.Active {
		a.db.Exec("DELETE FROM sessions WHERE user_id=?", id)
	}
	return map[string]int64{"id": id}, nil
}

var secretConfig = map[string]bool{"fiscal_csc_token": true, "fiscal_cert_senha": true}

func (a *App) getConfigH(w http.ResponseWriter, r *http.Request) (any, error) {
	m := a.getConfig()
	for k := range secretConfig {
		if m[k] != "" {
			m[k] = "********"
		}
	}
	return m, nil
}

func (a *App) putConfig(w http.ResponseWriter, r *http.Request) (any, error) {
	var in map[string]string
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if in["fiscal_ativo"] == "1" && emissor == nil {
		return nil, bad("A emissão de NFC-e ainda não está instalada (próxima fase). Deixe como Desativado.")
	}
	for k, v := range in {
		if _, ok := defaultConfig[k]; !ok {
			continue
		}
		if secretConfig[k] && v == "********" {
			continue
		}

		if _, err := a.db.Exec("INSERT INTO config(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", k, strings.TrimSpace(v)); err != nil {
			return nil, err
		}
	}
	return nil, nil
}

func (a *App) listCategories(w http.ResponseWriter, r *http.Request) (any, error) {
	rows, err := a.db.Query(`SELECT c.id, c.name, (SELECT COUNT(*) FROM products p WHERE p.category_id=c.id) FROM categories c ORDER BY c.name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	type cat struct {
		ID       int64  `json:"id"`
		Name     string `json:"name"`
		Products int    `json:"products"`
	}
	out := []cat{}
	for rows.Next() {
		var c cat
		rows.Scan(&c.ID, &c.Name, &c.Products)
		out = append(out, c)
	}
	return out, nil
}

func (a *App) createCategory(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct{ Name string }
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if strings.TrimSpace(in.Name) == "" {
		return nil, bad("Informe o nome da categoria.")
	}
	res, err := a.db.Exec("INSERT INTO categories(name) VALUES(?)", strings.TrimSpace(in.Name))
	if err != nil {
		return nil, err
	}
	id, _ := res.LastInsertId()
	return map[string]int64{"id": id}, nil
}

func (a *App) renameCategory(w http.ResponseWriter, r *http.Request) (any, error) {
	var in struct{ Name string }
	if err := decode(r, &in); err != nil {
		return nil, err
	}
	if strings.TrimSpace(in.Name) == "" {
		return nil, bad("Informe o nome da categoria.")
	}
	_, err := a.db.Exec("UPDATE categories SET name=? WHERE id=?", strings.TrimSpace(in.Name), pathID(r))
	return nil, err
}

func (a *App) deleteCategory(w http.ResponseWriter, r *http.Request) (any, error) {
	var n int
	a.db.QueryRow("SELECT COUNT(*) FROM products WHERE category_id=?", pathID(r)).Scan(&n)
	if n > 0 {
		return nil, bad("Essa categoria tem produtos. Mova os produtos antes de excluir.")
	}
	_, err := a.db.Exec("DELETE FROM categories WHERE id=?", pathID(r))
	return nil, err
}
