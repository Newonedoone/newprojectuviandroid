package main

import "testing"

func TestXIDAndOwner(t *testing.T) {
	f := filter{host: 30, companion: 31, allowed: map[uint32]bool{33: true}}
	if !f.accepts(33, []uint32{30}) || f.accepts(34, nil) || f.accepts(35, []uint32{100}) {
		t.Fatal("isolated mode must expose only the fixture")
	}
	f.external = true
	if !f.accepts(33, []uint32{30}) || f.accepts(31, nil) || f.accepts(32, []uint32{30}) ||
		!f.accepts(35, []uint32{100}) || !f.accepts(34, nil) {
		t.Fatal("only the main window of Uvi should be available even when the companion has no PID")
	}
}

func TestFrameAndShadow(t *testing.T) {
	w := surface{X: -920, Y: 200, Width: 500, Height: 340}
	w.margins([]uint32{4, 5, 30, 6}, 1)
	if w.X != -924 || w.Y != 170 || w.Width != 509 || w.Height != 376 {
		t.Fatalf("frame %+v", w)
	}
	w.margins([]uint32{7, 9, 10, 8}, -1)
	expected := surface{X: -917, Y: 180, Width: 493, Height: 358}
	if w != expected {
		t.Fatalf("shadow %+v", w)
	}
	w.margins([]uint32{0, 1, 2}, 1)
	w.margins([]uint32{0, 0xffffffff, 0, 1}, 1)
	if w != expected {
		t.Fatal("invalid extents changed the rectangle")
	}
}

func TestWorkspaces(t *testing.T) {
	for _, tc := range []struct {
		desktop []uint32
		want    bool
	}{{nil, true}, {[]uint32{0}, true}, {[]uint32{1}, false}, {[]uint32{0xffffffff}, true}} {
		p := properties{desktop: tc.desktop}
		if p.onDesktop([]uint32{0}) != tc.want || !p.onDesktop(nil) {
			t.Fatalf("workspace %v", tc.desktop)
		}
	}
}

func TestOcclusion(t *testing.T) {
	a := atoms{
		"_NET_WM_WINDOW_TYPE_DESKTOP": 1, "_NET_WM_WINDOW_TYPE_NORMAL": 2,
		"_NET_WM_STATE_HIDDEN": 3, "_NET_WM_STATE_FULLSCREEN": 4,
		"_NET_WM_STATE_SHADED": 5, "_NET_WM_STATE_MAXIMIZED_HORZ": 6,
		"_NET_WM_STATE_MAXIMIZED_VERT": 7,
	}
	for _, tc := range []struct {
		p               properties
		visible, normal bool
	}{
		{properties{}, true, true},
		{properties{kind: []uint32{1}}, false, false},
		{properties{kind: []uint32{2}}, true, true},
		{properties{kind: []uint32{9}}, true, false},
		{properties{transient: []uint32{8}}, true, false},
		{properties{state: []uint32{4, 3}}, false, false},
		{properties{state: []uint32{4}}, true, false},
		{properties{state: []uint32{5}}, true, false},
		{properties{state: []uint32{6}}, true, true},
		{properties{state: []uint32{6, 7}}, true, false},
	} {
		show, normal := tc.p.classify(a)
		if show != tc.visible || normal != tc.normal {
			t.Fatalf("classification %+v: %v, %v", tc.p, show, normal)
		}
	}
}
