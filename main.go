// Sistema Loja Varejo - PDV local com banco embutido (SQLite).
// Um único executável: servidor local + interface web aberta como janela de aplicativo.
package main

import (
	"context"
	"database/sql"
	"embed"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"time"
)

//go:embed web
var webFS embed.FS

var Version = "1.0.0"

type App struct {
	db      *sql.DB
	dataDir string
	srv     *http.Server
}

func dataDirectory() string {
	if d := os.Getenv("LOJA_DADOS"); d != "" {
		return d
	}
	if runtime.GOOS == "windows" {
		if pd := os.Getenv("ProgramData"); pd != "" {
			return filepath.Join(pd, "LojaVarejo")
		}
	}
	exe, err := os.Executable()
	if err != nil {
		return "dados"
	}
	return filepath.Join(filepath.Dir(exe), "dados")
}

func main() {
	port := flag.Int("porta", 8765, "porta do servidor local")
	noBrowser := flag.Bool("sem-janela", false, "não abrir a janela do sistema")
	listenAll := flag.Bool("rede", false, "aceitar conexões de outros computadores da rede")
	flag.Parse()

	addr := fmt.Sprintf("127.0.0.1:%d", *port)
	if *listenAll {
		addr = fmt.Sprintf("0.0.0.0:%d", *port)
	}
	url := fmt.Sprintf("http://127.0.0.1:%d/", *port)

	// Se já estiver rodando, apenas abre a janela.
	if c, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", *port), 400*time.Millisecond); err == nil {
		c.Close()
		if !*noBrowser {
			openWindow(url)
		}
		return
	}

	dir := dataDirectory()
	if err := os.MkdirAll(filepath.Join(dir, "backups"), 0o755); err != nil {
		log.Fatal(err)
	}
	if lf, err := os.OpenFile(filepath.Join(dir, "sistema.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644); err == nil {
		log.SetOutput(lf)
	}
	db, err := openDB(filepath.Join(dir, "loja.db"))
	if err != nil {
		log.Fatal("banco: ", err)
	}
	app := &App{db: db, dataDir: dir}
	go app.backupLoop()
	go app.updateLoop()

	sub, _ := fs.Sub(webFS, "web")
	mux := http.NewServeMux()
	app.routes(mux)
	mux.Handle("/", noCache(http.FileServer(http.FS(sub))))

	ln, err := net.Listen("tcp", addr)
	if err != nil {
		log.Fatal(err)
	}
	app.srv = &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	log.Printf("Loja Varejo %s rodando em %s (dados: %s)", Version, url, dir)
	if !*noBrowser {
		go openWindow(url)
	}
	if err := app.srv.Serve(ln); err != nil && err != http.ErrServerClosed {
		log.Fatal(err)
	}
	db.Close()
}

func (a *App) shutdown() {
	go func() {
		time.Sleep(300 * time.Millisecond)
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		a.srv.Shutdown(ctx)
	}()
}

func noCache(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-cache")
		h.ServeHTTP(w, r)
	})
}

// openWindow abre o sistema como janela de aplicativo (Edge/Chrome em modo app),
// ou no navegador padrão se não encontrar.
func openWindow(url string) {
	switch runtime.GOOS {
	case "windows":
		cands := []string{
			filepath.Join(os.Getenv("ProgramFiles(x86)"), `Microsoft\Edge\Application\msedge.exe`),
			filepath.Join(os.Getenv("ProgramFiles"), `Microsoft\Edge\Application\msedge.exe`),
			filepath.Join(os.Getenv("ProgramFiles"), `Google\Chrome\Application\chrome.exe`),
			filepath.Join(os.Getenv("ProgramFiles(x86)"), `Google\Chrome\Application\chrome.exe`),
			filepath.Join(os.Getenv("LocalAppData"), `Google\Chrome\Application\chrome.exe`),
		}
		for _, c := range cands {
			if _, err := os.Stat(c); err == nil {
				if exec.Command(c, "--app="+url, "--start-maximized").Start() == nil {
					return
				}
			}
		}
		exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	case "darwin":
		exec.Command("open", url).Start()
	default:
		exec.Command("xdg-open", url).Start()
	}
}
