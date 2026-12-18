// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"regexp"
	"sort"
	"strings"
)

// StyleScopeAttr is the attribute the surface root and its scoped style
// elements carry. Guest stylesheets are rewritten to selectors under it.
const StyleScopeAttr = "data-tsp-scope"

var (
	stylesheetNameRe    = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
	propertyRe          = regexp.MustCompile(`^(?:--[A-Za-z0-9_-]+|-?[A-Za-z][A-Za-z0-9-]*)$`)
	rootSafePropertyRe  = regexp.MustCompile(`(?i)^(?:--[A-Za-z0-9_-]+|color-scheme|color|background|background-color|background-image|font|font-family|font-size|font-style|font-variant|font-weight|line-height|letter-spacing|word-spacing|text-align|text-transform|text-rendering|white-space|word-break|overflow-wrap|direction|writing-mode|tab-size|caret-color|accent-color|opacity)$`)
	atRuleNameRe        = regexp.MustCompile(`^@([A-Za-z-]+)`)
	atScopeEmptyRe      = regexp.MustCompile(`(?i)^@scope\s*$`)
	hasPseudoRe         = regexp.MustCompile(`(?i):has\s*\(`)
	expressionRe        = regexp.MustCompile(`(?i)expression\s*\(`)
	imageSetRe          = regexp.MustCompile(`(?i)-?webkit-image-set\s*\(|image-set\s*\(`)
	stringURLRe         = regexp.MustCompile(`(?i)(?:^|[^-A-Za-z0-9_])(?:image|element|attr)\s*\(|-moz-element\s*\(`)
	scriptSchemeRe      = regexp.MustCompile(`(?i)(?:javascript|vbscript|progid)\s*:`)
	urlFunctionRe       = regexp.MustCompile(`(?i)url\s*\(`)
	stylesheetRootNames = []string{":root", "html", "body", ":scope"}
)

var forbiddenStyleProperties = map[string]struct{}{
	"behavior":           {},
	"-moz-binding":       {},
	"-webkit-app-region": {},
	"app-region":         {},
}

var nestingAtRules = map[string]struct{}{
	"media":          {},
	"supports":       {},
	"container":      {},
	"starting-style": {},
}

// IsStylesheetName reports whether name is a wire-legal stylesheet name
// (1-64 of A-Z a-z 0-9 _ -).
func IsStylesheetName(name string) bool {
	return stylesheetNameRe.MatchString(name)
}

// UTF8ByteLength is the UTF-8 byte length of text. Go strings are already
// UTF-8, so that is their byte length (matching style-scope.ts utf8ByteLength).
func UTF8ByteLength(text string) int {
	return len(text)
}

// ScopedStylesheet is one stylesheet rewritten to match only inside a scope.
type ScopedStylesheet struct {
	Name string
	CSS  string
}

// ScopeStylesheets scopes every valid sheet of one surface and enforces the
// per-sheet and per-surface byte budgets over the stored source. Output is
// sorted by name so Go map iteration cannot leak non-determinism into the
// rendered document.
func ScopeStylesheets(styles map[string]string, scope string) []ScopedStylesheet {
	out := make([]ScopedStylesheet, 0, len(styles))
	if len(styles) == 0 {
		return out
	}
	names := make([]string, 0, len(styles))
	for name := range styles {
		names = append(names, name)
	}
	sort.Strings(names)
	total := 0
	for _, name := range names {
		css := styles[name]
		if !IsStylesheetName(name) || css == "" {
			continue
		}
		bytes := UTF8ByteLength(css)
		if bytes > MaxStylesheetBytes || total+bytes > MaxStylesheetTotal {
			continue
		}
		total += bytes
		scoped := ScopeStylesheet(css, scope)
		if scoped != "" {
			out = append(out, ScopedStylesheet{Name: name, CSS: scoped})
		}
	}
	return out
}

// ScopeStylesheet rewrites every selector of a stylesheet so it matches only
// inside scope. Stylesheets are conservative: @import, @font-face, @keyframes,
// document-level at-rules and non-data URLs are dropped.
func ScopeStylesheet(css, scope string) string {
	prefix := `[` + StyleScopeAttr + `="` + cssString(scope) + `"]`
	clean := stripComments(css)
	if strings.TrimSpace(clean) == "" {
		return ""
	}
	return parseRules(clean, prefix)
}

// cssString quotes a CSS string value.
func cssString(value string) string {
	var out strings.Builder
	out.Grow(len(value) + 4)
	for i := 0; i < len(value); i++ {
		switch value[i] {
		case '\\':
			out.WriteString(`\\`)
		case '"':
			out.WriteString(`\"`)
		case '\r', '\n', '\f':
			out.WriteByte(' ')
		default:
			out.WriteByte(value[i])
		}
	}
	return out.String()
}

// stripComments removes CSS comments while preserving string literals.
func stripComments(css string) string {
	var out strings.Builder
	index := 0
	for index < len(css) {
		char := css[index]
		if char == '"' || char == '\'' {
			end := skipString(css, index)
			out.WriteString(css[index:end])
			index = end
		} else if char == '/' && index+1 < len(css) && css[index+1] == '*' {
			end := strings.Index(css[index+2:], "*/")
			if end < 0 {
				index = len(css)
			} else {
				index += 2 + end + 2
			}
			out.WriteByte(' ')
		} else {
			out.WriteByte(char)
			index++
		}
	}
	return out.String()
}

// skipString returns the index after the closing quote of the string starting
// at start, or len(css) when unterminated.
func skipString(css string, start int) int {
	quote := css[start]
	index := start + 1
	for index < len(css) {
		char := css[index]
		if char == '\\' {
			index += 2
			continue
		}
		index++
		if char == quote {
			return index
		}
	}
	return len(css)
}

// splitTopLevel splits text on separator at the top level, respecting strings,
// parentheses and brackets.
func splitTopLevel(text string, separator byte) []string {
	parts := make([]string, 0, 4)
	start := 0
	parens := 0
	brackets := 0
	for index := 0; index < len(text); index++ {
		char := text[index]
		if char == '"' || char == '\'' {
			index = skipString(text, index) - 1
			continue
		}
		switch char {
		case '(':
			parens++
		case ')':
			if parens > 0 {
				parens--
			}
		case '[':
			brackets++
		case ']':
			if brackets > 0 {
				brackets--
			}
		default:
			if char == separator && parens == 0 && brackets == 0 {
				parts = append(parts, text[start:index])
				start = index + 1
			}
		}
	}
	parts = append(parts, text[start:])
	return parts
}

func isCSSSpaceByte(char byte) bool {
	return char == ' ' || char == '\t' || char == '\n' || char == '\f' || char == '\r' || char == '\v'
}

func trimLeftCSSSpace(value string) string {
	index := 0
	for index < len(value) && isCSSSpaceByte(value[index]) {
		index++
	}
	return value[index:]
}

func containsHeaderSeparator(header string) bool {
	return strings.ContainsAny(header, "{};")
}

// parseRules parses a block of rules and returns the scoped CSS.
func parseRules(css, prefix string) string {
	var out strings.Builder
	index := 0
	for index < len(css) {
		for index < len(css) && isCSSSpaceByte(css[index]) {
			index++
		}
		if index >= len(css) {
			break
		}
		if css[index] == '}' {
			index++
			continue
		}
		headerStart := index
		open := -1
		statementEnd := -1
		parens := 0
		brackets := 0
		for ; index < len(css); index++ {
			char := css[index]
			if char == '"' || char == '\'' {
				index = skipString(css, index) - 1
				continue
			}
			switch char {
			case '(':
				parens++
			case ')':
				if parens > 0 {
					parens--
				}
			case '[':
				brackets++
			case ']':
				if brackets > 0 {
					brackets--
				}
			case '{':
				if parens == 0 && brackets == 0 {
					open = index
				}
			case ';':
				if parens == 0 && brackets == 0 {
					statementEnd = index
				}
			}
			if open >= 0 || statementEnd >= 0 {
				break
			}
		}
		if open < 0 {
			if statementEnd >= 0 {
				index = statementEnd + 1
				continue
			}
			break
		}
		header := strings.TrimSpace(css[headerStart:open])
		depth := 1
		closeIndex := open + 1
		for ; closeIndex < len(css); closeIndex++ {
			char := css[closeIndex]
			if char == '"' || char == '\'' {
				closeIndex = skipString(css, closeIndex) - 1
				continue
			}
			if char == '{' {
				depth++
			} else if char == '}' {
				depth--
				if depth == 0 {
					break
				}
			}
		}
		if depth != 0 {
			break
		}
		body := css[open+1 : closeIndex]
		index = closeIndex + 1
		if header == "" || containsHeaderSeparator(header) {
			continue
		}
		if header[0] == '@' {
			name := ""
			if matches := atRuleNameRe.FindStringSubmatch(header); len(matches) == 2 {
				name = strings.ToLower(matches[1])
			}
			switch name {
			case "scope":
				if atScopeEmptyRe.MatchString(header) {
					out.WriteString(parseRules(body, prefix))
				}
			case "layer":
				out.WriteString(parseRules(body, prefix))
			default:
				if _, ok := nestingAtRules[name]; ok {
					if inner := parseRules(body, prefix); inner != "" {
						out.WriteString(header)
						out.WriteByte('{')
						out.WriteString(inner)
						out.WriteByte('}')
					}
				}
			}
			continue
		}
		selectors := scopeSelectorList(header, prefix)
		if len(selectors.root) > 0 {
			if declarations := sanitizeDeclarations(body, true); declarations != "" {
				out.WriteString(strings.Join(selectors.root, ","))
				out.WriteByte('{')
				out.WriteString(declarations)
				out.WriteByte('}')
			}
		}
		if len(selectors.descendant) > 0 {
			if declarations := sanitizeDeclarations(body, false); declarations != "" {
				out.WriteString(strings.Join(selectors.descendant, ","))
				out.WriteByte('{')
				out.WriteString(declarations)
				out.WriteByte('}')
			}
		}
	}
	return out.String()
}

type scopedSelectorList struct {
	root       []string
	descendant []string
}

type scopedSelector struct {
	text string
	root bool
}

func scopeSelectorList(header, prefix string) scopedSelectorList {
	selectors := scopedSelectorList{root: make([]string, 0), descendant: make([]string, 0)}
	for _, part := range splitTopLevel(header, ',') {
		scoped, ok := scopeSelector(part, prefix)
		if !ok {
			continue
		}
		if scoped.root {
			selectors.root = append(selectors.root, scoped.text)
		} else {
			selectors.descendant = append(selectors.descendant, scoped.text)
		}
	}
	return selectors
}

func hasPrefixFold(value, prefix string) bool {
	if len(value) < len(prefix) {
		return false
	}
	for i := 0; i < len(prefix); i++ {
		a := value[i]
		if a >= 'A' && a <= 'Z' {
			a += 'a' - 'A'
		}
		if a != prefix[i] {
			return false
		}
	}
	return true
}

func isIdentChar(b byte) bool {
	return (b >= 'A' && b <= 'Z') || (b >= 'a' && b <= 'z') || (b >= '0' && b <= '9') || b == '_' || b == '-'
}

// rootSelectorPrefix matches ROOT_SELECTOR at the start of value and returns
// the prefix length.
func rootSelectorPrefix(value string) (int, bool) {
	for _, candidate := range stylesheetRootNames {
		if !hasPrefixFold(value, candidate) {
			continue
		}
		if len(value) == len(candidate) || !isIdentChar(value[len(candidate)]) {
			return len(candidate), true
		}
	}
	return 0, false
}

// hasNextRootSelector mirrors NEXT_ROOT_SELECTOR.
func hasNextRootSelector(rest string) bool {
	index := 0
	for index < len(rest) && isCSSSpaceByte(rest[index]) {
		index++
	}
	if index < len(rest) && (rest[index] == '>' || rest[index] == '~' || rest[index] == '+') {
		index++
		for index < len(rest) && isCSSSpaceByte(rest[index]) {
			index++
		}
	}
	for _, candidate := range stylesheetRootNames {
		if !hasPrefixFold(rest[index:], candidate) {
			continue
		}
		if len(rest)-index == len(candidate) || !isIdentChar(rest[index+len(candidate)]) {
			return true
		}
	}
	return false
}

func hasSelectorControl(value string) bool {
	for _, r := range value {
		if r <= 0x08 || r == 0x0b || (r >= 0x0e && r <= 0x1f) || r == 0x7f {
			return true
		}
	}
	return false
}

func hasDeclarationControl(value string) bool {
	for _, r := range value {
		if r <= 0x08 || r == 0x0b || r == 0x0c || (r >= 0x0e && r <= 0x1f) || r == 0x7f {
			return true
		}
	}
	return false
}

// scopeSelector scopes one selector, mapping document roots onto the surface
// root.
func scopeSelector(selector, prefix string) (scopedSelector, bool) {
	value := strings.TrimSpace(selector)
	if value == "" || utf16Length(value) > 4096 {
		return scopedSelector{}, false
	}
	if hasSelectorControl(value) {
		return scopedSelector{}, false
	}
	if strings.ContainsAny(value, "{};") {
		return scopedSelector{}, false
	}
	if strings.Contains(value, `\`) {
		return scopedSelector{}, false
	}
	if strings.HasPrefix(value, ">>>") {
		return scopedSelector{}, false
	}
	switch value[0] {
	case '+', '~', '|', '/':
		return scopedSelector{}, false
	}
	if rootLen, ok := rootSelectorPrefix(value); ok {
		rest := value[rootLen:]
		if hasNextRootSelector(rest) {
			return scopedSelector{}, false
		}
		trimmedRest := trimLeftCSSSpace(rest)
		if trimmedRest != "" {
			switch trimmedRest[0] {
			case '+', '~', '|', '/':
				return scopedSelector{}, false
			}
		}
		if hasPseudoRe.MatchString(rest) {
			return scopedSelector{}, false
		}
		return scopedSelector{text: prefix + rest, root: !hasTopLevelCombinator(rest)}, true
	}
	return scopedSelector{text: prefix + " " + value, root: false}, true
}

// hasTopLevelCombinator reports whether a selector has a top-level
// descendant/sibling/column combinator.
func hasTopLevelCombinator(value string) bool {
	parens := 0
	brackets := 0
	for index := 0; index < len(value); index++ {
		char := value[index]
		if char == '"' || char == '\'' {
			index = skipString(value, index) - 1
			continue
		}
		switch char {
		case '(':
			parens++
		case ')':
			if parens > 0 {
				parens--
			}
		case '[':
			brackets++
		case ']':
			if brackets > 0 {
				brackets--
			}
		default:
			if parens == 0 && brackets == 0 &&
				(isCSSSpaceByte(char) || char == '>' || char == '+' || char == '~' || char == '|') {
				return true
			}
		}
	}
	return false
}

// sanitizeDeclarations keeps safe declarations, dropping script hooks and
// non-data URL loads.
func sanitizeDeclarations(body string, rootSubject bool) string {
	declarations := make([]string, 0, 4)
	for _, part := range splitTopLevel(body, ';') {
		colon := topLevelColon(part)
		if colon < 0 {
			continue
		}
		property := strings.TrimSpace(part[:colon])
		value := strings.TrimSpace(part[colon+1:])
		if property == "" || value == "" {
			continue
		}
		if !propertyRe.MatchString(property) {
			continue
		}
		if rootSubject && !rootSafePropertyRe.MatchString(property) {
			continue
		}
		lower := strings.ToLower(property)
		if _, forbidden := forbiddenStyleProperties[lower]; forbidden {
			continue
		}
		if hasDeclarationControl(value) {
			continue
		}
		if strings.ContainsAny(value, "{}") {
			continue
		}
		if strings.Contains(value, `\`) {
			continue
		}
		if expressionRe.MatchString(value) {
			continue
		}
		if imageSetRe.MatchString(value) {
			continue
		}
		if stringURLRe.MatchString(value) {
			continue
		}
		if scriptSchemeRe.MatchString(value) {
			continue
		}
		if hasUnsafeURL(value) {
			continue
		}
		declarations = append(declarations, property+":"+value)
	}
	return strings.Join(declarations, ";")
}

// topLevelColon returns the first top-level colon in a declaration.
func topLevelColon(text string) int {
	parens := 0
	brackets := 0
	for index := 0; index < len(text); index++ {
		char := text[index]
		if char == '"' || char == '\'' {
			index = skipString(text, index) - 1
			continue
		}
		switch char {
		case '(':
			parens++
		case ')':
			if parens > 0 {
				parens--
			}
		case '[':
			brackets++
		case ']':
			if brackets > 0 {
				brackets--
			}
		case ':':
			if parens == 0 && brackets == 0 {
				return index
			}
		}
	}
	return -1
}

// hasUnsafeURL reports whether value contains a URL the sheet must not load.
// Every url(...) must be a data: URL; an unterminated or otherwise odd url(
// is unsafe.
func hasUnsafeURL(value string) bool {
	position := 0
	for position < len(value) {
		loc := urlFunctionRe.FindStringIndex(value[position:])
		if loc == nil {
			return false
		}
		index := position + loc[1]
		for index < len(value) && isCSSSpaceByte(value[index]) {
			index++
		}
		var quote byte
		if index < len(value) && (value[index] == '"' || value[index] == '\'') {
			quote = value[index]
			index++
		}
		start := index
		for index < len(value) {
			char := value[index]
			if quote != 0 {
				if char == quote {
					break
				}
			} else if char == ')' || char == '"' || char == '\'' {
				break
			}
			index++
		}
		url := strings.TrimSpace(value[start:index])
		if quote != 0 {
			index++
		}
		for index < len(value) && isCSSSpaceByte(value[index]) {
			index++
		}
		if index >= len(value) || value[index] != ')' {
			return true
		}
		if len(url) < 5 || !strings.EqualFold(url[:5], "data:") {
			return true
		}
		position = index + 1
	}
	return false
}
