package main

// X11 передаёт координаты в пикселях корневого окна. В DIP их переводит
// Electron. XID стабилен при перемещении и смене рамки оконным менеджером.
type surface struct {
	ID     uint32 `json:"id"`
	X      int    `json:"x"`
	Y      int    `json:"y"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Normal bool   `json:"normal"`
}

type filter struct {
	host, companion uint32
	external        bool
	allowed         map[uint32]bool
}

func (f filter) accepts(id uint32, pid []uint32) bool {
	if id == 0 || id == f.companion {
		return false
	}
	if f.allowed[id] {
		return true
	}
	return f.external && (len(pid) == 0 || pid[0] != f.host)
}

// _NET_FRAME_EXTENTS добавляет заголовок и рамку WM. В клиентской
// декорации GTK поля _GTK_FRAME_EXTENTS принадлежат прозрачной тени.
func (w *surface) margins(values []uint32, sign int) {
	if len(values) != 4 {
		return
	}
	for _, v := range values {
		if v > 65535 {
			return
		}
	}
	w.X -= sign * int(values[0])
	w.Y -= sign * int(values[2])
	w.Width += sign * int(values[0]+values[1])
	w.Height += sign * int(values[2]+values[3])
}

type properties struct {
	pid, desktop, kind, state, transient, frame, shadow []uint32
}

func (p properties) onDesktop(current []uint32) bool {
	return len(current) == 0 || len(p.desktop) == 0 || p.desktop[0] == 0xffffffff || p.desktop[0] == current[0]
}

func (p properties) classify(a atoms) (visible, normal bool) {
	if len(p.kind) > 0 && p.kind[0] == uint32(a["_NET_WM_WINDOW_TYPE_DESKTOP"]) {
		return false, false
	}
	normal = len(p.transient) == 0 && (len(p.kind) == 0 || p.kind[0] == uint32(a["_NET_WM_WINDOW_TYPE_NORMAL"]))
	var horizontal, vertical bool
	for _, state := range p.state {
		switch state {
		case uint32(a["_NET_WM_STATE_HIDDEN"]):
			return false, false
		case uint32(a["_NET_WM_STATE_FULLSCREEN"]), uint32(a["_NET_WM_STATE_SHADED"]):
			normal = false
		case uint32(a["_NET_WM_STATE_MAXIMIZED_HORZ"]):
			horizontal = true
		case uint32(a["_NET_WM_STATE_MAXIMIZED_VERT"]):
			vertical = true
		}
	}
	return true, normal && !(horizontal && vertical)
}
