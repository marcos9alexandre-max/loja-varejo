package main

import (
	"database/sql"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
	_ "modernc.org/sqlite"
)

const tsFmt = "2006-01-02 15:04:05"

func now() string { return time.Now().Format(tsFmt) }

var migrations = []string{
	// v1
	`
CREATE TABLE config (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
CREATE TABLE users (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, login TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'caixa', active INTEGER NOT NULL DEFAULT 1,
  must_change INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL);
CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
CREATE TABLE products (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, category_id INTEGER REFERENCES categories(id),
  unit TEXT NOT NULL DEFAULT 'UN', cost INTEGER NOT NULL DEFAULT 0, price INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, ncm TEXT NOT NULL DEFAULT '', cest TEXT NOT NULL DEFAULT '',
  cfop TEXT NOT NULL DEFAULT '5102', origem TEXT NOT NULL DEFAULT '0', csosn TEXT NOT NULL DEFAULT '102',
  notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE variants (
  id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id), name TEXT NOT NULL DEFAULT '',
  barcode TEXT UNIQUE, sku TEXT NOT NULL DEFAULT '', price INTEGER, cost INTEGER,
  stock REAL NOT NULL DEFAULT 0, min_stock REAL NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
CREATE INDEX idx_variants_product ON variants(product_id);
CREATE TABLE stock_moves (
  id INTEGER PRIMARY KEY, variant_id INTEGER NOT NULL REFERENCES variants(id), type TEXT NOT NULL,
  qty REAL NOT NULL, stock_after REAL NOT NULL, unit_cost INTEGER, note TEXT NOT NULL DEFAULT '',
  user_id INTEGER, sale_id INTEGER, created_at TEXT NOT NULL);
CREATE INDEX idx_moves_variant ON stock_moves(variant_id, created_at);
CREATE TABLE cash_sessions (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, opened_at TEXT NOT NULL, opening_amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'aberto', closed_at TEXT, closed_by INTEGER,
  counted TEXT NOT NULL DEFAULT '{}', expected TEXT NOT NULL DEFAULT '{}', notes TEXT NOT NULL DEFAULT '');
CREATE TABLE cash_moves (
  id INTEGER PRIMARY KEY, session_id INTEGER NOT NULL REFERENCES cash_sessions(id), type TEXT NOT NULL,
  amount INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', user_id INTEGER, created_at TEXT NOT NULL);
CREATE TABLE sales (
  id INTEGER PRIMARY KEY, session_id INTEGER REFERENCES cash_sessions(id), user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL, subtotal INTEGER NOT NULL, discount INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL,
  customer_cpf TEXT NOT NULL DEFAULT '', customer_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'concluida', canceled_at TEXT, canceled_by INTEGER, cancel_reason TEXT NOT NULL DEFAULT '',
  fiscal_status TEXT NOT NULL DEFAULT 'nao_emitida', fiscal_number INTEGER, fiscal_key TEXT NOT NULL DEFAULT '',
  fiscal_protocol TEXT NOT NULL DEFAULT '', fiscal_xml TEXT NOT NULL DEFAULT '', fiscal_msg TEXT NOT NULL DEFAULT '');
CREATE INDEX idx_sales_date ON sales(created_at);
CREATE TABLE sale_items (
  id INTEGER PRIMARY KEY, sale_id INTEGER NOT NULL REFERENCES sales(id), variant_id INTEGER NOT NULL REFERENCES variants(id),
  description TEXT NOT NULL, barcode TEXT NOT NULL DEFAULT '', qty REAL NOT NULL, unit_price INTEGER NOT NULL,
  discount INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL, unit_cost INTEGER NOT NULL DEFAULT 0);
CREATE INDEX idx_items_sale ON sale_items(sale_id);
CREATE TABLE sale_payments (
  id INTEGER PRIMARY KEY, sale_id INTEGER NOT NULL REFERENCES sales(id), method TEXT NOT NULL,
  amount INTEGER NOT NULL, change_amount INTEGER NOT NULL DEFAULT 0);
CREATE INDEX idx_pay_sale ON sale_payments(sale_id);
`,
	// v2 - crediário
	`
CREATE TABLE customers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, cpf TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '', credit_limit INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE installments (
  id INTEGER PRIMARY KEY, sale_id INTEGER NOT NULL REFERENCES sales(id), customer_id INTEGER NOT NULL REFERENCES customers(id),
  number INTEGER NOT NULL, count INTEGER NOT NULL, due_date TEXT NOT NULL, amount INTEGER NOT NULL,
  paid INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'aberta', paid_at TEXT);
CREATE INDEX idx_inst_customer ON installments(customer_id, status);
CREATE INDEX idx_inst_sale ON installments(sale_id);
CREATE TABLE installment_payments (
  id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL, installment_id INTEGER NOT NULL REFERENCES installments(id),
  amount INTEGER NOT NULL, method TEXT NOT NULL, session_id INTEGER, user_id INTEGER, receipt_no INTEGER NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX idx_instpay_session ON installment_payments(session_id);
ALTER TABLE sales ADD COLUMN customer_id INTEGER REFERENCES customers(id);
`,
}

var defaultConfig = map[string]string{
	"loja_nome":              "Minha Loja de Variedades",
	"loja_cnpj":              "",
	"loja_ie":                "",
	"loja_razao":             "",
	"loja_endereco":          "",
	"loja_bairro":            "",
	"loja_cidade":            "",
	"loja_uf":                "",
	"loja_cep":               "",
	"loja_codigo_municipio":  "",
	"loja_telefone":          "",
	"cupom_rodape":           "Obrigado pela preferência! Volte sempre.",
	"cupom_imprimir_auto":    "1",
	"cupom_largura_mm":       "80",
	"desconto_max_caixa":     "5",
	"estoque_negativo":       "1",
	"fiscal_ativo":           "0",
	"fiscal_regime":          "1",
	"fiscal_ambiente":        "2",
	"fiscal_serie":           "1",
	"fiscal_proximo_numero":  "1",
	"fiscal_csc_id":          "",
	"fiscal_csc_token":       "",
	"fiscal_certificado":     "",
	"fiscal_cert_senha":      "",
	"prefixo_codigo_interno": "200",
	"backup_pasta":           "",
	"atualizacao_auto":       "1",
}

func openDB(path string) (*sql.DB, error) {
	dsn := "file:" + filepath.ToSlash(path) + "?_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)&_pragma=synchronous(NORMAL)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if err := migrate(db); err != nil {
		return nil, err
	}
	return db, nil
}

func migrate(db *sql.DB) error {
	var v int
	if err := db.QueryRow("PRAGMA user_version").Scan(&v); err != nil {
		return err
	}
	for i := v; i < len(migrations); i++ {
		tx, err := db.Begin()
		if err != nil {
			return err
		}
		if _, err := tx.Exec(migrations[i]); err != nil {
			tx.Rollback()
			return fmt.Errorf("migração %d: %w", i+1, err)
		}
		if _, err := tx.Exec(fmt.Sprintf("PRAGMA user_version = %d", i+1)); err != nil {
			tx.Rollback()
			return err
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}
	for k, val := range defaultConfig {
		db.Exec("INSERT OR IGNORE INTO config(key,value) VALUES(?,?)", k, val)
	}
	var n int
	db.QueryRow("SELECT COUNT(*) FROM users").Scan(&n)
	if n == 0 {
		h, _ := bcrypt.GenerateFromPassword([]byte("admin"), bcrypt.DefaultCost)
		_, err := db.Exec("INSERT INTO users(name,login,pass_hash,role,must_change,created_at) VALUES(?,?,?,?,1,?)",
			"Administrador", "admin", string(h), "admin", now())
		if err != nil {
			return err
		}
		db.Exec("INSERT OR IGNORE INTO categories(name) VALUES('Geral')")
	}
	return nil
}

func (a *App) getConfig() map[string]string {
	m := map[string]string{}
	rows, err := a.db.Query("SELECT key, value FROM config")
	if err != nil {
		return m
	}
	defer rows.Close()
	for rows.Next() {
		var k, v string
		rows.Scan(&k, &v)
		m[k] = v
	}
	return m
}

func (a *App) cfg(key string) string {
	var v string
	a.db.QueryRow("SELECT value FROM config WHERE key=?", key).Scan(&v)
	return v
}

// backupNow grava uma cópia consistente do banco na pasta de backups.
func (a *App) backupNow(name string) (string, error) {
	dst := filepath.Join(a.dataDir, "backups", name)
	os.Remove(dst)
	if _, err := a.db.Exec("VACUUM INTO ?", dst); err != nil {
		return "", err
	}
	return dst, nil
}

func (a *App) backupLoop() {
	for {
		name := "loja-" + time.Now().Format("2006-01-02") + ".db"
		if _, err := os.Stat(filepath.Join(a.dataDir, "backups", name)); os.IsNotExist(err) {
			if _, err := a.backupNow(name); err != nil {
				log.Println("backup:", err)
			}
			a.pruneBackups(30)
		}
		a.copyToExtraFolder(name)
		time.Sleep(time.Hour)
	}
}

func (a *App) pruneBackups(keep int) {
	entries, _ := os.ReadDir(filepath.Join(a.dataDir, "backups"))
	var names []string
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), "loja-") && strings.HasSuffix(e.Name(), ".db") {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	for len(names) > keep {
		os.Remove(filepath.Join(a.dataDir, "backups", names[0]))
		names = names[1:]
	}
}

// copyToExtraFolder copia o backup diário para a pasta extra configurada
// (pen drive, OneDrive, outro disco), se ela estiver disponível no momento.
func (a *App) copyToExtraFolder(name string) {
	dir := strings.TrimSpace(a.cfg("backup_pasta"))
	if dir == "" {
		return
	}
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		return
	}
	dstDir := filepath.Join(dir, "LojaVarejo-backups")
	dst := filepath.Join(dstDir, name)
	if _, err := os.Stat(dst); err == nil {
		return
	}
	if err := os.MkdirAll(dstDir, 0o755); err != nil {
		return
	}
	if err := copyFile(filepath.Join(a.dataDir, "backups", name), dst); err != nil {
		log.Println("backup extra:", err)
	}
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	tmp := dst + ".tmp"
	out, err := os.Create(tmp)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		os.Remove(tmp)
		return err
	}
	if err := out.Close(); err != nil {
		os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, dst)
}
