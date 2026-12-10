//go:build !windows

package main

import (
	"os"
	"path/filepath"
)

func removableDrives() []map[string]string {
	out := []map[string]string{}
	for _, base := range []string{"/media", "/run/media", "/Volumes"} {
		m, _ := filepath.Glob(filepath.Join(base, "*"))
		m2, _ := filepath.Glob(filepath.Join(base, "*", "*"))
		for _, d := range append(m, m2...) {
			if st, err := os.Stat(d); err == nil && st.IsDir() {
				out = append(out, map[string]string{"path": d, "label": d, "kind": "Unidade"})
			}
		}
	}
	return out
}
