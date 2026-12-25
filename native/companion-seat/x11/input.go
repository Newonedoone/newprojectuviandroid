package main

import (
	"bufio"
	"encoding/binary"
	"io"
	"os"

	"github.com/jezek/xgb"
	"github.com/jezek/xgb/shape"
	x "github.com/jezek/xgb/xproto"
)

// Координаты границ в DIP. Соседние полосы делят одну и ту же границу
// даже при дробном масштабе. Реальный размер берём у X-сервера.
type span struct{ Left, Top, Right, Bottom uint16 }

func inputRects(width, height, edge, pixelsX, pixelsY uint16, spans []span) ([]x.Rectangle, bool) {
	if width == 0 || height == 0 || pixelsX == 0 || pixelsY == 0 ||
		pixelsX > 32767 || pixelsY > 32767 || edge > width || edge > height {
		return nil, false
	}
	scale := func(n, size, pixels uint16) uint16 {
		return uint16((uint32(n)*uint32(pixels) + uint32(size)/2) / uint32(size))
	}
	if edge > 0 {
		spans = append(spans, span{0, 0, width, edge}, span{0, height - edge, width, height},
			span{0, 0, edge, height}, span{width - edge, 0, width, height})
	}
	rects := make([]x.Rectangle, 0, len(spans))
	for _, s := range spans {
		if s.Left >= s.Right || s.Right > width || s.Top >= s.Bottom || s.Bottom > height {
			return nil, false
		}
		left, right := scale(s.Left, width, pixelsX), scale(s.Right, width, pixelsX)
		top, bottom := scale(s.Top, height, pixelsY), scale(s.Bottom, height, pixelsY)
		if right > left && bottom > top {
			rects = append(rects, x.Rectangle{X: int16(left), Y: int16(top), Width: right - left, Height: bottom - top})
		}
	}
	return rects, true
}

// Меняем только ShapeInput. Видимая форма окна, субтитры и уголки остаются
// нетронутыми. Пустой список без рамки пропускает мышь через всё окно.
func serveInput(c *xgb.Conn, win x.Window) bool {
	if shape.Init(c) != nil {
		return false
	}
	in := bufio.NewReader(os.Stdin)
	for {
		var header struct{ Width, Height, Edge, Count uint16 }
		if err := binary.Read(in, binary.LittleEndian, &header); err != nil {
			return err == io.EOF
		}
		if header.Count > 8192 {
			return false
		}
		spans := make([]span, header.Count, int(header.Count)+4)
		if binary.Read(in, binary.LittleEndian, spans) != nil {
			return false
		}
		g, err := x.GetGeometry(c, x.Drawable(win)).Reply()
		if err != nil || g == nil || g.Root == win {
			return false
		}
		rects, ok := inputRects(header.Width, header.Height, header.Edge, g.Width, g.Height, spans)
		if !ok || shape.RectanglesChecked(c, shape.SoSet, shape.SkInput, x.ClipOrderingUnsorted, win, 0, 0, rects).Check() != nil {
			return false
		}
		if _, err := os.Stdout.Write([]byte{1}); err != nil {
			return false
		}
	}
}
