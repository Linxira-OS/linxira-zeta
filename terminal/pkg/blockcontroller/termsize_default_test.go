package blockcontroller

import (
	"testing"

	"github.com/wavetermdev/waveterm/pkg/util/shellutil"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

func TestGetTermSizeFallbackMatchesShellutil(t *testing.T) {
	got := getTermSize(&waveobj.Block{})
	want := shellutil.DefaultTermSize()
	if got != want {
		t.Fatalf("getTermSize() = %+v, want shellutil default %+v", got, want)
	}
	if got.Rows != 24 || got.Cols != 80 {
		t.Fatalf("fallback = %dx%d, want 24x80", got.Rows, got.Cols)
	}
}
