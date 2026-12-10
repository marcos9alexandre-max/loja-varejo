package main

import (
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestNewerVersion(t *testing.T) {
	cases := []struct {
		a, b string
		want bool
	}{{"1.2.0", "1.1.0", true}, {"1.10.0", "1.9.9", true}, {"1.1.0", "1.1.0", false}, {"v2.0", "1.9.9", true}, {"1.0.9", "1.1.0", false}}
	for _, c := range cases {
		if got := newerVersion(c.a, c.b); got != c.want {
			t.Errorf("newerVersion(%s,%s)=%v", c.a, c.b, got)
		}
	}
}

func TestDownloadVerified(t *testing.T) {
	body := []byte("instalador de teste")
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write(body) }))
	defer srv.Close()
	sum := sha256.Sum256(body)
	dst := filepath.Join(t.TempDir(), "setup.exe")
	if err := downloadVerified(srv.URL, hex.EncodeToString(sum[:]), dst); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(dst); string(b) != string(body) {
		t.Fatal("conteúdo diferente")
	}
	bad := filepath.Join(t.TempDir(), "bad.exe")
	if err := downloadVerified(srv.URL, "00"+hex.EncodeToString(sum[1:]), bad); err == nil {
		t.Fatal("hash errado deveria falhar")
	}
	if _, err := os.Stat(bad); err == nil {
		t.Fatal("arquivo com hash errado não pode ficar")
	}
}
