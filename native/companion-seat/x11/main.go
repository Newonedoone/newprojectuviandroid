// По умолчанию один процесс на попытку посадки. Для области мыши
// используется отдельный режим с одним соединением на окно компаньона.
package main

import (
	"bufio"
	"encoding/json"
	"flag"
	"os"
	"strconv"
	"time"

	"github.com/jezek/xgb"
	x "github.com/jezek/xgb/xproto"
)

type atoms map[string]x.Atom

func intern(c *xgb.Conn) atoms {
	names := []string{
		"_NET_CLIENT_LIST_STACKING", "_NET_CURRENT_DESKTOP", "_NET_WM_DESKTOP",
		"_NET_WM_PID", "_NET_WM_WINDOW_TYPE", "_NET_WM_WINDOW_TYPE_DESKTOP",
		"_NET_WM_WINDOW_TYPE_NORMAL", "_NET_WM_STATE", "_NET_WM_STATE_HIDDEN",
		"_NET_WM_STATE_FULLSCREEN", "_NET_WM_STATE_MAXIMIZED_HORZ",
		"_NET_WM_STATE_MAXIMIZED_VERT", "_NET_WM_STATE_SHADED",
		"_NET_FRAME_EXTENTS", "_GTK_FRAME_EXTENTS",
	}
	pending := make([]x.InternAtomCookie, len(names))
	for i, name := range names {
		pending[i] = x.InternAtom(c, false, uint16(len(name)), name)
	}
	a := make(atoms, len(names))
	for i, req := range pending {
		reply, err := req.Reply()
		if err != nil || reply == nil || reply.Atom == 0 {
			return nil
		}
		a[names[i]] = reply.Atom
	}
	return a
}

// Все запрашиваемые свойства — массивы 32-битных чисел.
// Если окно закрылось между чтениями, пропускаем его в этом кадре.
func words(req x.GetPropertyCookie) ([]uint32, bool) {
	r, err := req.Reply()
	if err != nil || r == nil || r.BytesAfter != 0 {
		return nil, false
	}
	if r.Type == x.AtomNone {
		return nil, true
	}
	if r.Format != 32 || len(r.Value)%4 != 0 {
		return nil, false
	}
	values := make([]uint32, len(r.Value)/4)
	for i := range values {
		values[i] = xgb.Get32(r.Value[i*4:])
	}
	return values, true
}

type client struct {
	props  properties
	bounds surface
	dirty  bool
}

type reader struct {
	conn    *xgb.Conn
	root    x.Window
	atoms   atoms
	filter  filter
	clients map[uint32]*client
	refresh time.Time
}

// Запрашиваем свойства пакетом. Изменения свойств и геометрии поступают
// через подписку этого соединения, маски остальных клиентов не меняются.
func (r *reader) describe(id uint32) *client {
	c, w, a := r.conn, x.Window(id), r.atoms
	x.ChangeWindowAttributes(c, w, x.CwEventMask, []uint32{x.EventMaskStructureNotify | x.EventMaskPropertyChange})
	var p properties
	fields := []struct {
		atom, kind x.Atom
		dst        *[]uint32
	}{
		{a["_NET_WM_PID"], x.AtomCardinal, &p.pid},
		{a["_NET_WM_DESKTOP"], x.AtomCardinal, &p.desktop},
		{a["_NET_WM_WINDOW_TYPE"], x.AtomAtom, &p.kind},
		{a["_NET_WM_STATE"], x.AtomAtom, &p.state},
		{x.AtomWmTransientFor, x.AtomWindow, &p.transient},
		{a["_NET_FRAME_EXTENTS"], x.AtomCardinal, &p.frame},
		{a["_GTK_FRAME_EXTENTS"], x.AtomCardinal, &p.shadow},
	}
	requests := make([]x.GetPropertyCookie, len(fields))
	for i, f := range fields {
		requests[i] = x.GetProperty(c, false, w, f.atom, f.kind, 0, 64)
	}
	valid := true
	for i, req := range requests {
		values, ok := words(req)
		*fields[i].dst = values
		valid = valid && ok
	}
	if !valid {
		return nil
	}
	return &client{props: p, dirty: true}
}

func (r *reader) geometry(id uint32, p properties) surface {
	c, w := r.conn, x.Window(id)
	attributes := x.GetWindowAttributes(c, w)
	geometry := x.GetGeometry(c, x.Drawable(w))
	position := x.TranslateCoordinates(c, w, r.root, 0, 0)
	attr, e1 := attributes.Reply()
	g, e2 := geometry.Reply()
	pos, e3 := position.Reply()
	if e1 != nil || e2 != nil || e3 != nil || attr == nil || g == nil || pos == nil ||
		attr.MapState != x.MapStateViewable || attr.Class == x.WindowClassInputOnly || !pos.SameScreen {
		return surface{}
	}
	frame := surface{ID: id, X: int(pos.DstX), Y: int(pos.DstY), Width: int(g.Width), Height: int(g.Height), Normal: !attr.OverrideRedirect}
	frame.margins(p.frame, 1)
	frame.margins(p.shadow, -1)
	if frame.Width <= 0 || frame.Height <= 0 {
		return surface{}
	}
	return frame
}

func (r *reader) changes() {
	a := r.atoms
	for {
		ev, err := r.conn.PollForEvent()
		if err != nil {
			continue
		}
		if ev == nil {
			return
		}
		var id x.Window
		switch event := ev.(type) {
		case x.PropertyNotifyEvent:
			switch event.Atom {
			case a["_NET_WM_PID"], a["_NET_WM_DESKTOP"], a["_NET_WM_WINDOW_TYPE"], a["_NET_WM_STATE"],
				a["_NET_FRAME_EXTENTS"], a["_GTK_FRAME_EXTENTS"], x.AtomWmTransientFor:
				delete(r.clients, uint32(event.Window))
			}
		case x.DestroyNotifyEvent:
			delete(r.clients, uint32(event.Window))
		case x.ConfigureNotifyEvent:
			id = event.Window
		case x.MapNotifyEvent:
			id = event.Window
		case x.UnmapNotifyEvent:
			id = event.Window
		case x.ReparentNotifyEvent:
			id = event.Window
		}
		if item := r.clients[uint32(id)]; item != nil {
			item.dirty = true
		}
	}
}

func (r *reader) snapshot(tracked uint32) []surface {
	c, root, a := r.conn, r.root, r.atoms
	order := x.GetProperty(c, false, root, a["_NET_CLIENT_LIST_STACKING"], x.AtomWindow, 0, 8192)
	workspace := x.GetProperty(c, false, root, a["_NET_CURRENT_DESKTOP"], x.AtomCardinal, 0, 1)
	ids, ok := words(order)
	desktop, valid := words(workspace)
	if !ok || !valid {
		return nil
	}
	r.changes()
	// Некоторые WM перемещают родительскую рамку без события клиента.
	// Саму опору читаем каждый раз. Остальные окна сверяем раз в секунду.
	if time.Now().After(r.refresh) {
		r.clients = make(map[uint32]*client, len(ids))
		r.refresh = time.Now().Add(time.Second)
	}
	list := make([]surface, 0, len(ids))
	// EWMH упорядочивает окна от заднего к переднему.
	for i := len(ids) - 1; i >= 0; i-- {
		id := ids[i]
		if id == 0 || id == r.filter.companion || (!r.filter.external && !r.filter.allowed[id]) {
			continue
		}
		item := r.clients[id]
		if item == nil {
			item = r.describe(id)
			if item == nil {
				continue
			}
			r.clients[id] = item
		}
		p := item.props
		if !r.filter.accepts(id, p.pid) || !p.onDesktop(desktop) {
			continue
		}
		show, normal := p.classify(a)
		if !show {
			continue
		}
		if item.dirty || id == tracked {
			item.bounds = r.geometry(id, p)
			item.dirty = false
		}
		if item.bounds.ID != 0 {
			w := item.bounds
			w.Normal = w.Normal && normal
			list = append(list, w)
		}
	}
	return list
}

func main() {
	pid := flag.Uint("host-pid", 0, "Uvi process ID")
	skip := flag.Uint("companion", 0, "Companion window ID")
	external := flag.Bool("include-external", false, "Include windows from other applications")
	input := flag.Bool("input-region", false, "Set the companion input shape")
	check := flag.Bool("check-x11", false, "Check X11 availability for the Linux launcher")
	flag.Parse()
	if *check {
		// Только при запуске пакета. Ограничиваем и подключение, и ожидание
		// ответа X-сервера. Не запрашиваем список окон и не читаем stdin.
		defer time.AfterFunc(time.Second, func() { os.Exit(1) }).Stop()
		c, err := xgb.NewConn()
		if err != nil || c.DefaultScreen < 0 || c.DefaultScreen >= len(x.Setup(c).Roots) {
			os.Exit(1)
		}
		c.Close()
		return
	}
	if *pid == 0 || *pid > 0xffffffff || *skip > 0xffffffff {
		os.Exit(2)
	}
	f := filter{uint32(*pid), uint32(*skip), *external, make(map[uint32]bool)}
	for _, arg := range flag.Args() {
		id, err := strconv.ParseUint(arg, 10, 32)
		if err != nil || id == 0 {
			os.Exit(2)
		}
		f.allowed[uint32(id)] = true
	}
	out := json.NewEncoder(os.Stdout)
	c, err := xgb.NewConn()
	if err != nil {
		_ = out.Encode(nil)
		return
	}
	defer c.Close()
	if *input {
		if *skip == 0 || !serveInput(c, x.Window(*skip)) {
			os.Exit(1)
		}
		return
	}
	setup := x.Setup(c)
	if c.DefaultScreen < 0 || c.DefaultScreen >= len(setup.Roots) {
		_ = out.Encode(nil)
		return
	}
	r := reader{conn: c, root: setup.DefaultScreen(c).Root, atoms: intern(c), filter: f}
	if r.atoms == nil {
		_ = out.Encode(nil)
		return
	}
	in := bufio.NewScanner(os.Stdin)
	for in.Scan() {
		var tracked uint64
		if in.Text() != "" {
			tracked, err = strconv.ParseUint(in.Text(), 10, 32)
			if err != nil {
				return
			}
		}
		list := r.snapshot(uint32(tracked))
		if out.Encode(list) != nil || list == nil {
			return
		}
	}
}
