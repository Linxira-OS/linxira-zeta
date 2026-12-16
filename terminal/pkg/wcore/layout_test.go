package wcore

import (
	"testing"

	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

func TestStarterLayoutHasNoPlaceholderBlocks(t *testing.T) {
	hasTerm := false
	for _, item := range GetStarterLayout() {
		if item.BlockDef == nil {
			continue
		}
		view, _ := item.BlockDef.Meta[waveobj.MetaKey_View].(string)
		if view == "term" {
			hasTerm = true
		}
		if view == "web" || view == "preview" {
			t.Fatalf("starter layout creates placeholder %q block", view)
		}
	}
	if !hasTerm {
		t.Fatal("starter layout must include a terminal block")
	}
}

func TestNewTabLayoutDoesNotAddAWebBlock(t *testing.T) {
	for _, item := range GetNewTabLayout() {
		if item.BlockDef != nil && item.BlockDef.Meta[waveobj.MetaKey_View] == "web" {
			t.Fatalf("new tabs must not create a web block")
		}
	}
}
