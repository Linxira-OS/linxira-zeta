package wcore

import (
	"strings"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

const zetaRepositoryURL = "https://github.com/Linxira-OS/linxira-zeta"

func TestStarterLayoutUsesZetaRepository(t *testing.T) {
	var webURL string
	for _, item := range GetStarterLayout() {
		if item.BlockDef == nil {
			continue
		}
		view := item.BlockDef.Meta[waveobj.MetaKey_View]
		url, _ := item.BlockDef.Meta[waveobj.MetaKey_Url].(string)
		if strings.Contains(strings.ToLower(url), "wavetermdev") {
			t.Fatalf("starter layout still carries an upstream Wave URL: %q", url)
		}
		if view == "web" {
			webURL = url
		}
	}
	if webURL != zetaRepositoryURL {
		t.Fatalf("starter web block = %q, want %q", webURL, zetaRepositoryURL)
	}
}

func TestNewTabLayoutDoesNotAddAWebBlock(t *testing.T) {
	for _, item := range GetNewTabLayout() {
		if item.BlockDef != nil && item.BlockDef.Meta[waveobj.MetaKey_View] == "web" {
			t.Fatalf("new tabs must not create a web block")
		}
	}
}
