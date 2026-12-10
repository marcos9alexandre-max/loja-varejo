//go:build windows

package main

import "golang.org/x/sys/windows"

// removableDrives lista pen drives / cartões de memória (e também discos externos USB).
func removableDrives() []map[string]string {
	out := []map[string]string{}
	mask, err := windows.GetLogicalDrives()
	if err != nil {
		return out
	}
	for i := 0; i < 26; i++ {
		if mask&(1<<uint(i)) == 0 {
			continue
		}
		root := string(rune('A'+i)) + `:\`
		p, _ := windows.UTF16PtrFromString(root)
		t := windows.GetDriveType(p)
		if t != windows.DRIVE_REMOVABLE && !(t == windows.DRIVE_FIXED && i > 2) {
			continue
		}
		var name [261]uint16
		windows.GetVolumeInformation(p, &name[0], uint32(len(name)), nil, nil, nil, nil, 0)
		label := windows.UTF16ToString(name[:])
		kind := "Pen drive / cartão"
		if t == windows.DRIVE_FIXED {
			kind = "Disco"
		}
		if label == "" {
			label = kind
		}
		out = append(out, map[string]string{"path": root, "label": root + " " + label, "kind": kind})
	}
	return out
}
