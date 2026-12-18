// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"reflect"
	"strings"
	"testing"
)

const testScope = ":r0:"
const testPrefix = `[data-tsp-scope=":r0:"]`

func TestUTF8ByteLength(t *testing.T) {
	if UTF8ByteLength("abc") != 3 || UTF8ByteLength("界") != 3 || UTF8ByteLength("🧲") != 4 || UTF8ByteLength("a界🧲") != 8 {
		t.Fatal("utf8 byte lengths wrong")
	}
}

func TestStylesheetNames(t *testing.T) {
	for _, name := range []string{"theme", "zeta-theme_2"} {
		if !IsStylesheetName(name) {
			t.Fatalf("%q should be valid", name)
		}
	}
	for _, name := range []string{"", "bad name", "../theme", strings.Repeat("x", 65)} {
		if IsStylesheetName(name) {
			t.Fatalf("%q should be invalid", name)
		}
	}
}

func TestScopeStylesheetSelectorsAndRoots(t *testing.T) {
	css := ScopeStylesheet(
		".card{color:red}:root{--tone:red}html body .x{padding:1px}body.dark>.y{margin:0}",
		testScope,
	)
	if !strings.Contains(css, testPrefix+" .card{color:red}") {
		t.Fatalf("missing card: %s", css)
	}
	if !strings.Contains(css, testPrefix+"{--tone:red}") {
		t.Fatalf("missing root: %s", css)
	}
	if strings.Contains(css, "html body") {
		t.Fatalf("unscoped html body: %s", css)
	}
	if !strings.Contains(css, testPrefix+".dark>.y{margin:0}") {
		t.Fatalf("missing body.dark: %s", css)
	}
}

func TestScopeStylesheetRootSafeProperties(t *testing.T) {
	css := ScopeStylesheet(
		":root{position:fixed;inset:0;z-index:99999;color:red;--tone:blue}.card{position:fixed;inset:0}",
		testScope,
	)
	if !strings.Contains(css, testPrefix+"{color:red;--tone:blue}") {
		t.Fatalf("root declarations = %s", css)
	}
	if strings.Contains(css, ":root") || strings.Contains(css, "z-index") {
		t.Fatalf("unsafe root decl survived: %s", css)
	}
	if !strings.Contains(css, testPrefix+" .card{position:fixed;inset:0}") {
		t.Fatalf("descendant decl dropped: %s", css)
	}
}

func TestScopeStylesheetAtRules(t *testing.T) {
	css := ScopeStylesheet(
		"@media (min-width: 1px){.a{color:red}}@supports (display:grid){.b{display:grid}}@scope{:scope{--x:1}.c{color:blue}}",
		testScope,
	)
	for _, want := range []string{
		`@media (min-width: 1px){` + testPrefix + ` .a{color:red}}`,
		`@supports (display:grid){` + testPrefix + ` .b{display:grid}}`,
		testPrefix + `{--x:1}`,
		testPrefix + ` .c{color:blue}`,
	} {
		if !strings.Contains(css, want) {
			t.Fatalf("missing %q in %s", want, css)
		}
	}
	layered := ScopeStylesheet("@layer guest{.a{color:red}}", testScope)
	if !strings.Contains(layered, testPrefix+" .a{color:red}") || strings.Contains(layered, "@layer") {
		t.Fatalf("layer not unwrapped: %s", layered)
	}
	palette := ScopeStylesheet(
		"@scope{:scope{color-scheme:dark;--tsp-theme-text:rgb(1,2,3)}.tsp-tok-text{color:var(--tsp-theme-text)}.tsp-tok-background{background-color:rgb(4,5,6)}}",
		testScope,
	)
	for _, want := range []string{
		testPrefix + `{color-scheme:dark;--tsp-theme-text:rgb(1,2,3)}`,
		testPrefix + ` .tsp-tok-text{color:var(--tsp-theme-text)}`,
		testPrefix + ` .tsp-tok-background{background-color:rgb(4,5,6)}`,
	} {
		if !strings.Contains(palette, want) {
			t.Fatalf("missing palette rule %q in %s", want, palette)
		}
	}
}

func TestScopeStylesheetDropsDangerousRules(t *testing.T) {
	css := ScopeStylesheet(strings.Join([]string{
		"@import url(https://example.com/x.css);",
		"@font-face{font-family:x;src:url(https://example.com/x.woff2)}",
		"@keyframes spin{from{opacity:0}to{opacity:1}}",
		"@page{margin:0}",
		"@property --x{syntax:'<length>';inherits:false;initial-value:0}",
		".remote{background:url(https://example.com/x.png)}",
		".local{background:url('data:image/png;base64,AA')}",
		`.escaped{background:\75 rl(https://example.com/x.png)}`,
		".drag{-webkit-app-region:drag;app-region:drag;color:red}",
		".fn{background:image('https://example.com/x.png');color:green}",
		".attr{content:attr(data-x);color:orange}",
		".script{background:javascript:alert(1);color:purple}",
	}, ""), testScope)
	for _, forbidden := range []string{"@import", "@font-face", "@keyframes", "@page", "@property", "https://example.com", ".escaped", "app-region", "attr(", "javascript:"} {
		if strings.Contains(css, forbidden) {
			t.Fatalf("forbidden %q survived: %s", forbidden, css)
		}
	}
	for _, want := range []string{
		`.local{background:url('data:image/png;base64,AA')}`,
		testPrefix + ` .drag{color:red}`,
		testPrefix + ` .fn{color:green}`,
		testPrefix + ` .attr{color:orange}`,
		testPrefix + ` .script{color:purple}`,
	} {
		if !strings.Contains(css, want) {
			t.Fatalf("missing %q in %s", want, css)
		}
	}
}

func TestScopeStylesheetSiblingProtection(t *testing.T) {
	css := ScopeStylesheet(strings.Join([]string{
		"+ .outside{color:red}",
		"~ .outside{color:red}",
		":root + .outside{color:red}",
		":root:has(+ .outside){color:red}",
		"| .outside{color:red}",
		">>> .outside{color:red}",
		".inside>.x{color:blue}",
	}, ""), testScope)
	if strings.Contains(css, ".outside") {
		t.Fatalf("sibling selector survived: %s", css)
	}
	if !strings.Contains(css, testPrefix+" .inside>.x{color:blue}") {
		t.Fatalf("inside selector missing: %s", css)
	}
}

func TestScopeStylesheetMalformedAndComments(t *testing.T) {
	css := ScopeStylesheet(
		".safe{color:red}@media x} .evil{background:url(https://example.com/x)} .later{color:blue}",
		testScope,
	)
	if !strings.Contains(css, testPrefix+" .safe{color:red}") || !strings.Contains(css, testPrefix+" .later{color:blue}") {
		t.Fatalf("safe/later missing: %s", css)
	}
	if strings.Contains(css, ".evil") || strings.Contains(css, "https://example.com") {
		t.Fatalf("malformed header leaked: %s", css)
	}
	lines := ScopeStylesheet(".card,\n  .panel{color:red}", testScope)
	if !strings.Contains(lines, testPrefix+" .card,"+testPrefix+" .panel{color:red}") {
		t.Fatalf("selector list = %s", lines)
	}
	commented := ScopeStylesheet(".a{color:red}/* a comment */ .b{color:blue} .tail{", testScope)
	if !strings.Contains(commented, testPrefix+" .a{color:red}") || !strings.Contains(commented, testPrefix+" .b{color:blue}") || strings.Contains(commented, "comment") {
		t.Fatalf("comments = %s", commented)
	}
	if empty := ScopeStylesheet("/* only a comment */", testScope); empty != "" {
		t.Fatalf("comment-only = %q", empty)
	}
}

func TestScopeStylesheetsBudgets(t *testing.T) {
	if MaxStylesheetBytes*4 != MaxStylesheetTotal {
		t.Fatalf("budget constants changed: %d %d", MaxStylesheetBytes, MaxStylesheetTotal)
	}
	padded := func(bytes int) string {
		rule := ".x{color:red}"
		return rule + strings.Repeat(" ", bytes-len(rule))
	}
	sheet := padded(MaxStylesheetBytes)
	styles := map[string]string{
		"one":      sheet,
		"two":      sheet,
		"three":    sheet,
		"four":     sheet,
		"five":     sheet,
		"huge":     strings.Repeat("b", MaxStylesheetBytes+1),
		"bad name": ".x{}",
	}
	scoped := ScopeStylesheets(styles, testScope)
	names := make([]string, 0, len(scoped))
	for _, item := range scoped {
		names = append(names, item.Name)
	}
	if !reflect.DeepEqual(names, []string{"five", "four", "one", "three"}) {
		t.Fatalf("scoped names = %#v", names)
	}
	small := ScopeStylesheets(map[string]string{
		"one": padded(60 * 1024),
		"two": ".x{color:red}",
	}, testScope)
	if len(small) != 2 {
		t.Fatalf("small sheets = %#v", small)
	}
}
