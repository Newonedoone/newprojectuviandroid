package main

import (
	"testing"

	x "github.com/jezek/xgb/xproto"
)

func TestInputRects(t *testing.T) {
	// На экране 125% соседние строки должны смыкаться, просвет между
	// ногами и прозрачные поля с каждой стороны остаются свободными.
	spans := []span{{12, 4, 24, 6}, {12, 6, 16, 8}, {20, 6, 24, 8}}
	rects, ok := inputRects(40, 20, 0, 50, 25, spans)
	if !ok || len(rects) != 3 ||
		rects[0] != (x.Rectangle{X: 15, Y: 5, Width: 15, Height: 3}) ||
		rects[1] != (x.Rectangle{X: 15, Y: 8, Width: 5, Height: 2}) ||
		rects[2] != (x.Rectangle{X: 25, Y: 8, Width: 5, Height: 2}) {
		t.Fatalf("silhouette: %+v", rects)
	}
	rects, ok = inputRects(40, 20, 5, 80, 40, nil)
	if !ok || len(rects) != 4 || rects[1].Y != 30 || rects[3].X != 70 || rects[3].Width != 10 {
		t.Fatalf("resize border: %+v", rects)
	}
	if rects, ok = inputRects(1, 1, 0, 80, 40, nil); !ok || len(rects) != 0 {
		t.Fatalf("click-through: %+v", rects)
	}
	for _, s := range []span{{4, 4, 4, 5}, {6, 5, 4, 8}, {0, 0, 40, 21}, {15, 2, 41, 5}} {
		if _, ok := inputRects(40, 20, 0, 50, 25, []span{s}); ok {
			t.Fatalf("accepted invalid span %+v", s)
		}
	}
}
