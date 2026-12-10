package main

// Atualização automática.
//
// Os instaladores ficam no repositório PÚBLICO loja-varejo-releases do GitHub, na pasta
// versoes/, e o arquivo latest.json na raiz aponta para a versão mais recente:
//
//	{"version":"1.2.0","setup_url":"https://.../LojaVarejo-Setup-1.2.0.exe",
//	 "sha256":"...","notes":"...","published":"2026-12-10"}
//
// O sistema consulta latest.json (raw.githubusercontent.com) ao abrir e a cada 6 horas.
// Sem internet nada acontece. Quando há versão nova, aparece um aviso; o gerente clica
// em "Atualizar": o sistema faz backup, baixa o instalador, confere o SHA-256 e roda o
// instalador em modo silencioso, que fecha o sistema, atualiza e abre de novo.
// Os dados ficam em ProgramData e não são tocados.

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

const defaultUpdateURL = "https://raw.githubusercontent.com/marcos9alexandre-max/loja-varejo-releases/main/latest.json"

type ReleaseInfo struct {
	Version   string `json:"version"`
	SetupURL  string `json:"setup_url"`
	SHA256    string `json:"sha256"`
	Notes     string `json:"notes"`
	Published string `json:"published"`
}

type updateState struct {
	mu        sync.Mutex
	Latest    *ReleaseInfo
	CheckedAt string
	Status    string // "", "baixando", "instalando", "erro"
	Message   string
}

var upd updateState

func updateURL() string {
	if u := os.Getenv("LOJA_UPDATE_URL"); u != "" {
		return u
	}
	return defaultUpdateURL
}

// newerVersion: true se a for maior que b (formato 1.2.3).
func newerVersion(a, b string) bool {
	pa, pb := strings.Split(strings.TrimPrefix(a, "v"), "."), strings.Split(strings.TrimPrefix(b, "v"), ".")
	for i := 0; i < 3; i++ {
		var x, y int
		if i < len(pa) {
			x, _ = strconv.Atoi(pa[i])
		}
		if i < len(pb) {
			y, _ = strconv.Atoi(pb[i])
		}
		if x != y {
			return x > y
		}
	}
	return false
}

func (a *App) checkUpdate() error {
	if a.cfg("atualizacao_auto") == "0" {
		return nil
	}
	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Get(updateURL())
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("servidor de atualização respondeu %d", resp.StatusCode)
	}
	var info ReleaseInfo
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&info); err != nil {
		return err
	}
	if info.Version == "" || info.SetupURL == "" || len(info.SHA256) != 64 {
		return fmt.Errorf("arquivo de versão inválido")
	}
	upd.mu.Lock()
	upd.Latest = &info
	upd.CheckedAt = now()
	upd.mu.Unlock()
	return nil
}

func (a *App) updateLoop() {
	time.Sleep(20 * time.Second) // deixa o sistema abrir primeiro
	for {
		if err := a.checkUpdate(); err != nil {
			log.Println("verificação de atualização:", err) // normal quando está sem internet
		}
		time.Sleep(6 * time.Hour)
	}
}

func (a *App) updateStatus(w http.ResponseWriter, r *http.Request) (any, error) {
	if r.URL.Query().Get("check") == "1" {
		if err := a.checkUpdate(); err != nil {
			return nil, bad("Não foi possível verificar agora (sem internet?): " + err.Error())
		}
	}
	upd.mu.Lock()
	defer upd.mu.Unlock()
	res := map[string]any{"current": Version, "checked_at": upd.CheckedAt, "status": upd.Status, "message": upd.Message, "available": false}
	if upd.Latest != nil {
		res["latest"] = upd.Latest.Version
		res["notes"] = upd.Latest.Notes
		res["available"] = newerVersion(upd.Latest.Version, Version)
	}
	return res, nil
}

func (a *App) updateInstall(w http.ResponseWriter, r *http.Request) (any, error) {
	upd.mu.Lock()
	info := upd.Latest
	busy := upd.Status == "baixando" || upd.Status == "instalando"
	upd.mu.Unlock()
	if busy {
		return nil, bad("A atualização já está em andamento.")
	}
	if info == nil || !newerVersion(info.Version, Version) {
		return nil, bad("Não há versão nova para instalar.")
	}
	if runtime.GOOS != "windows" {
		return nil, bad("A atualização automática funciona só no Windows.")
	}
	setStatus("baixando", "Fazendo backup e baixando a versão "+info.Version+"...")
	go func() {
		if err := a.doUpdate(info); err != nil {
			log.Println("atualização:", err)
			setStatus("erro", err.Error())
		}
	}()
	return map[string]string{"status": "baixando"}, nil
}

func setStatus(s, msg string) {
	upd.mu.Lock()
	upd.Status, upd.Message = s, msg
	upd.mu.Unlock()
}

func (a *App) doUpdate(info *ReleaseInfo) error {
	// 1. backup antes de tudo
	if _, err := a.backupNow("antes-atualizacao-" + Version + "-" + time.Now().Format("20060102-150405") + ".db"); err != nil {
		return fmt.Errorf("backup falhou, atualização cancelada: %w", err)
	}
	// 2. download
	dir := filepath.Join(a.dataDir, "atualizacoes")
	os.MkdirAll(dir, 0o755)
	dst := filepath.Join(dir, "LojaVarejo-Setup-"+info.Version+".exe")
	if err := downloadVerified(info.SetupURL, info.SHA256, dst); err != nil {
		return err
	}
	// 4. roda o instalador silencioso (pede permissão do Windows); ele fecha, atualiza e reabre o sistema
	setStatus("instalando", "Instalando a versão "+info.Version+". O sistema vai fechar e abrir de novo sozinho.")
	if err := exec.Command("cmd", "/c", "start", "", dst, "/S").Start(); err != nil {
		return fmt.Errorf("não consegui abrir o instalador: %w", err)
	}
	return nil
}

// downloadVerified baixa url para dst e só mantém o arquivo se o SHA-256 conferir.
func downloadVerified(url, sum, dst string) error {
	client := &http.Client{Timeout: 10 * time.Minute}
	resp, err := client.Get(url)
	if err != nil {
		return fmt.Errorf("download falhou: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("download falhou: HTTP %d", resp.StatusCode)
	}
	f, err := os.Create(dst + ".part")
	if err != nil {
		return err
	}
	h := sha256.New()
	_, err = io.Copy(io.MultiWriter(f, h), io.LimitReader(resp.Body, 300<<20))
	f.Close()
	if err != nil {
		os.Remove(dst + ".part")
		return fmt.Errorf("download interrompido: %w", err)
	}
	if got := hex.EncodeToString(h.Sum(nil)); !strings.EqualFold(got, sum) {
		os.Remove(dst + ".part")
		return fmt.Errorf("o arquivo baixado não confere (hash diferente). Atualização cancelada")
	}
	os.Remove(dst)
	return os.Rename(dst+".part", dst)
}
