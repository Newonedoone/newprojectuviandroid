//go:build linux || darwin

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// Имитируем установленный пакет с симлинком, без запуска Electron и X-сервера.
func TestLinuxLauncher(t *testing.T) {
	dir := t.TempDir()
	path := func(name string) string { return filepath.Join(dir, "Uvi test", name) }
	launcher, err := os.ReadFile("../../../build/linux-launcher.sh")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(path("resources"), 0755); err != nil {
		t.Fatal(err)
	}
	for name, data := range map[string]string{
		"uvi":                       string(launcher),
		"resources/uvi-window-list": "#!/bin/sh\n[ \"$1\" = --check-x11 ] && [ \"$DISPLAY\" = :1 ]\n",
		"uvi-bin":                   "#!/bin/sh\nprintf '%s\\0' \"$APPIMAGE\" \"$@\"\n",
	} {
		if err := os.WriteFile(path(name), []byte(data), 0755); err != nil {
			t.Fatal(err)
		}
	}
	link := filepath.Join(dir, "uvi")
	if err := os.Symlink(path("uvi"), link); err != nil {
		t.Fatal(err)
	}

	const x11 = "--ozone-platform=x11"
	for _, tc := range []struct {
		name, display, node string
		args                []string
		addX11              bool
	}{
		{"default", ":1", "", nil, true},
		{"unavailable", ":2", "", nil, false},
		{"no display", "", "", nil, false},
		{"relaunch", ":1", "", []string{x11}, false},
		{"wayland", ":1", "", []string{"--ozone-platform=wayland"}, false},
		{"node", ":1", "1", nil, false},
		{"child", ":1", "", []string{"--type=relauncher"}, false},
		{"separator", ":1", "", []string{"--", "--ozone-platform=wayland"}, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			args := append(tc.args, "", "a b", "$HOME", "*")
			image := path("Uvi test.AppImage")
			cmd := exec.Command(link, args...)
			cmd.Env = []string{"PATH=/usr/bin:/bin", "APPIMAGE=" + image, "DISPLAY=" + tc.display, "ELECTRON_RUN_AS_NODE=" + tc.node}
			want := []string{image}
			if tc.addX11 {
				want = append(want, x11)
			}
			expect := strings.Join(append(want, args...), "\x00") + "\x00"
			if out, err := cmd.CombinedOutput(); err != nil || string(out) != expect {
				t.Fatalf("got %q (%v), want %q", out, err, expect)
			}
		})
	}
}
