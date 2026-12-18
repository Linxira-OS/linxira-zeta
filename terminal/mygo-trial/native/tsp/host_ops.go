// SPDX-License-Identifier: Apache-2.0

package tsp

import (
	"math"
	"strings"
)

// hostNode is one immutable entry of the host's wire node index. Every
// mutation replaces the *hostNode rather than mutating an existing value so
// previously published Documents stay valid.
type hostNode struct {
	id       string
	kind     string
	props    map[string]any
	children []string
	parentID string // "" means the surface root (the wire's null parent)
	settled  bool
	reveal   string
	scroll   string
}

// surfaceState is the host's immutable state for one open surface. Every
// accepted mutation replaces the whole value.
type surfaceState struct {
	id        string
	rootID    string
	mode      SurfaceMode
	title     string
	role      string
	font      string
	listen    bool // effective value; wire `listen === false` disables it
	closable  bool
	styles    map[string]string
	seq       float64
	focusedID string // "" represents wire null
	nodes     map[string]*hostNode
	revision  int
	suspended bool
	kept      bool
	document  Document
}

func isIDValue(value any) (string, bool) {
	text, ok := value.(string)
	if !ok {
		return "", false
	}
	length := utf16Length(text)
	if length == 0 || length > 1024 {
		return "", false
	}
	return text, true
}

func asObject(value any) (map[string]any, bool) {
	record, ok := value.(map[string]any)
	if !ok || record == nil {
		return nil, false
	}
	return record, true
}

func asBool(value any) (bool, bool) {
	flag, ok := value.(bool)
	return flag, ok
}

func isTrue(value any) bool {
	flag, ok := value.(bool)
	return ok && flag
}

func opAt(op []any, index int) any {
	if index < 0 || index >= len(op) {
		return nil
	}
	return op[index]
}

func parseNonNegInt(value any) (int, bool) {
	number, ok := value.(float64)
	if !ok || math.IsNaN(number) || math.IsInf(number, 0) || math.Trunc(number) != number || number < 0 {
		return 0, false
	}
	if number >= float64(math.MaxInt) {
		return math.MaxInt, true
	}
	return int(number), true
}

func parseFiniteNumber(value any) (float64, bool) {
	number, ok := value.(float64)
	if !ok || math.IsNaN(number) || math.IsInf(number, 0) {
		return 0, false
	}
	return number, true
}

func intFromSeq(seq float64) int {
	if math.IsNaN(seq) || math.IsInf(seq, 0) || seq >= float64(math.MaxInt) || seq <= float64(math.MinInt) {
		return 0
	}
	return int(seq)
}

func stringToUTF16(text string) []uint16 {
	units := make([]uint16, 0, len(text))
	for _, r := range text {
		if r > 0xFFFF {
			hi, lo := utf16EncodeRune(r)
			units = append(units, uint16(hi), uint16(lo))
		} else {
			units = append(units, uint16(r))
		}
	}
	return units
}

func utf16ToString(units []uint16) string {
	var out strings.Builder
	out.Grow(len(units))
	for i := 0; i < len(units); i++ {
		unit := units[i]
		if unit >= 0xd800 && unit <= 0xdbff && i+1 < len(units) && units[i+1] >= 0xdc00 && units[i+1] <= 0xdfff {
			r := 0x10000 + (rune(unit-0xd800) << 10) + rune(units[i+1]-0xdc00)
			out.WriteRune(r)
			i++
			continue
		}
		if unit >= 0xd800 && unit <= 0xdfff {
			// Go strings cannot carry a lone UTF-16 surrogate; replace it the
			// way TextDecoder would.
			out.WriteRune('\uFFFD')
			continue
		}
		out.WriteRune(rune(unit))
	}
	return out.String()
}

// spliceUTF16 mirrors JavaScript String.prototype.slice over UTF-16 code
// units, matching the wire editor positions.
func spliceUTF16(current string, at, del int, text string) string {
	units := stringToUTF16(current)
	start := at
	if start > len(units) {
		start = len(units)
	}
	var tail []uint16
	if del < len(units)-start {
		tail = units[start+del:]
	}
	insert := stringToUTF16(text)
	out := make([]uint16, 0, start+len(insert)+len(tail))
	out = append(out, units[:start]...)
	out = append(out, insert...)
	out = append(out, tail...)
	return utf16ToString(out)
}

type builtSubtree struct {
	root  *hostNode
	nodes []*hostNode
}

// buildSubtree flattens one wire node and its children into host nodes,
// rejecting a malformed subtree. Unknown component kinds are retained so a
// newer guest can rely on the renderer's forward-compatible fallback; props
// stay opaque.
func buildSubtree(raw any, parentID string, depth int, seen map[string]struct{}) (builtSubtree, bool) {
	if depth > MaxNodeDepth {
		return builtSubtree{}, false
	}
	record, ok := asObject(raw)
	if !ok {
		return builtSubtree{}, false
	}
	id, ok := isIDValue(record["id"])
	if !ok {
		return builtSubtree{}, false
	}
	kind, ok := record["k"].(string)
	if !ok || kind == "" {
		return builtSubtree{}, false
	}
	if _, duplicate := seen[id]; duplicate {
		return builtSubtree{}, false
	}
	seen[id] = struct{}{}

	var children []string
	var descendants []*hostNode
	if rawChildren, present := record["c"]; present {
		childList, ok := rawChildren.([]any)
		if !ok {
			return builtSubtree{}, false
		}
		children = make([]string, 0, len(childList))
		for _, childRaw := range childList {
			child, ok := buildSubtree(childRaw, id, depth+1, seen)
			if !ok {
				return builtSubtree{}, false
			}
			children = append(children, child.root.id)
			descendants = append(descendants, child.nodes...)
		}
	}
	props := map[string]any{}
	if p, ok := asObject(record["p"]); ok {
		props = p
	}
	node := &hostNode{
		id:       id,
		kind:     kind,
		props:    props,
		children: children,
		parentID: parentID,
	}
	nodes := make([]*hostNode, 0, 1+len(descendants))
	nodes = append(nodes, node)
	nodes = append(nodes, descendants...)
	return builtSubtree{root: node, nodes: nodes}, true
}

// subtreeIds returns every id in the subtree rooted at id, including id.
func subtreeIds(nodes map[string]*hostNode, id string) map[string]struct{} {
	found := make(map[string]struct{})
	stack := []string{id}
	for len(stack) > 0 {
		next := stack[len(stack)-1]
		stack = stack[:len(stack)-1]
		if _, seen := found[next]; seen {
			continue
		}
		node := nodes[next]
		if node == nil {
			continue
		}
		found[next] = struct{}{}
		stack = append(stack, node.children...)
	}
	return found
}

func detachChild(nodes map[string]*hostNode, parentID, childID string) {
	parent := nodes[parentID]
	if parent == nil {
		return
	}
	found := false
	for _, child := range parent.children {
		if child == childID {
			found = true
			break
		}
	}
	if !found {
		return
	}
	nextChildren := make([]string, 0, len(parent.children)-1)
	for _, child := range parent.children {
		if child != childID {
			nextChildren = append(nextChildren, child)
		}
	}
	copyNode := *parent
	copyNode.children = nextChildren
	nodes[parentID] = &copyNode
}

func removeSubtree(nodes map[string]*hostNode, id string) {
	node := nodes[id]
	if node == nil {
		return
	}
	ids := subtreeIds(nodes, id)
	if node.parentID != "" {
		detachChild(nodes, node.parentID, id)
	}
	for removed := range ids {
		delete(nodes, removed)
	}
}

func insertChild(nodes map[string]*hostNode, parentID, childID string, before *string) {
	parent := nodes[parentID]
	if parent == nil {
		return
	}
	rest := make([]string, 0, len(parent.children))
	for _, child := range parent.children {
		if child != childID {
			rest = append(rest, child)
		}
	}
	index := len(rest)
	if before != nil {
		for i, child := range rest {
			if child == *before {
				index = i
				break
			}
		}
	}
	nextChildren := make([]string, 0, len(rest)+1)
	nextChildren = append(nextChildren, rest[:index]...)
	nextChildren = append(nextChildren, childID)
	nextChildren = append(nextChildren, rest[index:]...)
	copyNode := *parent
	copyNode.children = nextChildren
	nodes[parentID] = &copyNode
}

func builtContains(nodes []*hostNode, id string) bool {
	for _, node := range nodes {
		if node.id == id {
			return true
		}
	}
	return false
}

func nodePropsWith(node *hostNode) map[string]any {
	props := make(map[string]any, len(node.props)+1)
	for key, value := range node.props {
		props[key] = value
	}
	return props
}

// applyOp applies one frame op to the frame-local node map. It returns an
// empty string on success and a wire error message otherwise.
func applyOp(nodes map[string]*hostNode, rawOp any) string {
	op, ok := rawOp.([]any)
	if !ok || len(op) == 0 {
		return "malformed op"
	}
	name, ok := op[0].(string)
	if !ok {
		return "malformed op"
	}
	switch name {
	case "add":
		id, ok := isIDValue(opAt(op, 1))
		if !ok {
			return "malformed add"
		}
		parentID, ok := isIDValue(opAt(op, 2))
		if !ok {
			return "malformed add"
		}
		if len(op) <= 3 {
			return "malformed add"
		}
		var before *string
		if op[3] != nil {
			value, ok := isIDValue(op[3])
			if !ok {
				return "malformed add"
			}
			before = &value
		}
		built, ok := buildSubtree(opAt(op, 4), parentID, 0, make(map[string]struct{}))
		if !ok || built.root.id != id {
			return "malformed add node"
		}
		parent := nodes[parentID]
		if parent == nil || id == parentID {
			return "missing add parent"
		}
		if builtContains(built.nodes, parentID) {
			return "add cycle"
		}
		if before != nil && builtContains(built.nodes, *before) {
			return "add before own subtree"
		}
		existing := subtreeIds(nodes, id)
		if _, replaced := existing[parentID]; replaced {
			return "add parent under replaced subtree"
		}
		for _, node := range built.nodes {
			if node.id == built.root.id {
				continue
			}
			if _, exists := nodes[node.id]; exists {
				if _, replaced := existing[node.id]; !replaced {
					return "duplicate add id"
				}
			}
		}
		if len(nodes)-len(existing)+len(built.nodes) > MaxNodesPerSurface {
			return "node limit"
		}
		removeSubtree(nodes, id)
		for _, node := range built.nodes {
			nodes[node.id] = node
		}
		insertChild(nodes, parentID, id, before)
		return ""
	case "set":
		id, ok := isIDValue(opAt(op, 1))
		node := nodes[id]
		props, propsOK := asObject(opAt(op, 2))
		if !ok || node == nil || !propsOK {
			return "malformed set"
		}
		merged := make(map[string]any, len(node.props)+len(props))
		for key, value := range node.props {
			merged[key] = value
		}
		for key, value := range props {
			merged[key] = value
		}
		copyNode := *node
		copyNode.props = merged
		nodes[node.id] = &copyNode
		return ""
	case "text":
		id, ok := isIDValue(opAt(op, 1))
		node := nodes[id]
		mode, modeOK := opAt(op, 2).(string)
		text, textOK := opAt(op, 3).(string)
		if !ok || node == nil || !modeOK || (mode != "append" && mode != "replace") || !textOK {
			return "malformed text"
		}
		current, _ := node.props["text"].(string)
		next := text
		if mode == "append" {
			next = current + text
		}
		if utf16Length(next) > MaxTextLength {
			return "text limit"
		}
		props := nodePropsWith(node)
		props["text"] = next
		copyNode := *node
		copyNode.props = props
		nodes[node.id] = &copyNode
		return ""
	case "splice":
		id, ok := isIDValue(opAt(op, 1))
		node := nodes[id]
		at, atOK := parseNonNegInt(opAt(op, 2))
		del, delOK := parseNonNegInt(opAt(op, 3))
		text, textOK := opAt(op, 4).(string)
		if !ok || node == nil || !atOK || !delOK || !textOK {
			return "malformed splice"
		}
		current, _ := node.props["text"].(string)
		next := spliceUTF16(current, at, del, text)
		if utf16Length(next) > MaxTextLength {
			return "text limit"
		}
		props := nodePropsWith(node)
		props["text"] = next
		copyNode := *node
		copyNode.props = props
		nodes[node.id] = &copyNode
		return ""
	case "move":
		id, ok := isIDValue(opAt(op, 1))
		node := nodes[id]
		parentID, parentOK := isIDValue(opAt(op, 2))
		if !ok || node == nil || !parentOK || len(op) <= 3 {
			return "malformed move"
		}
		var before *string
		if op[3] != nil {
			value, ok := isIDValue(op[3])
			if !ok {
				return "malformed move"
			}
			before = &value
		}
		if nodes[parentID] == nil || parentID == node.id {
			return "missing move parent"
		}
		subtree := subtreeIds(nodes, node.id)
		if _, cycle := subtree[parentID]; cycle {
			return "move cycle"
		}
		if before != nil {
			if _, cycle := subtree[*before]; cycle {
				return "move cycle"
			}
		}
		if node.parentID != "" {
			detachChild(nodes, node.parentID, node.id)
		}
		copyNode := *node
		copyNode.parentID = parentID
		nodes[node.id] = &copyNode
		insertChild(nodes, parentID, node.id, before)
		return ""
	case "del":
		id, ok := isIDValue(opAt(op, 1))
		node := nodes[id]
		if !ok || node == nil {
			return "missing del node"
		}
		if node.parentID == "" {
			return "cannot delete surface root"
		}
		removeSubtree(nodes, id)
		return ""
	case "settle":
		id, ok := isIDValue(opAt(op, 1))
		node := nodes[id]
		if !ok || node == nil {
			return "missing settle node"
		}
		copyNode := *node
		copyNode.settled = true
		nodes[node.id] = &copyNode
		return ""
	case "reveal":
		id, ok := isIDValue(opAt(op, 1))
		node := nodes[id]
		where, whereOK := opAt(op, 2).(string)
		if !ok || node == nil || !whereOK || (where != "start" && where != "end" && where != "nearest") {
			return "malformed reveal"
		}
		copyNode := *node
		copyNode.reveal = where
		nodes[node.id] = &copyNode
		return ""
	case "scroll":
		id, ok := isIDValue(opAt(op, 1))
		node := nodes[id]
		by, byOK := opAt(op, 2).(string)
		valid := by == "line-up" || by == "line-down" || by == "page-up" || by == "page-down" || by == "start" || by == "end"
		if !ok || node == nil || !byOK || !valid {
			return "malformed scroll"
		}
		copyNode := *node
		copyNode.scroll = by
		nodes[node.id] = &copyNode
		return ""
	default:
		return "unknown op " + name
	}
}

// buildDocument normalizes the host node index into the renderer's Document
// tree: rootID plus child links become Node trees, and reveal/scroll
// directives ride on the affected nodes.
func buildDocument(nodes map[string]*hostNode, rootID string) Document {
	doc := Document{Nodes: make(map[string]*Node, len(nodes))}
	visited := make(map[string]struct{}, len(nodes))
	var build func(id string, parent *Node) *Node
	build = func(id string, parent *Node) *Node {
		if _, seen := visited[id]; seen {
			return nil
		}
		hostNode := nodes[id]
		if hostNode == nil {
			return nil
		}
		visited[id] = struct{}{}
		node := &Node{
			ID:     hostNode.id,
			Kind:   hostNode.kind,
			Props:  hostNode.props,
			Reveal: hostNode.reveal,
			Scroll: hostNode.scroll,
		}
		doc.Nodes[id] = node
		if parent == nil {
			doc.Roots = append(doc.Roots, node)
		}
		for _, childID := range hostNode.children {
			if child := build(childID, node); child != nil {
				node.Children = append(node.Children, child)
			}
		}
		return node
	}
	build(rootID, nil)
	return doc
}

func copyStringMap(source map[string]string) map[string]string {
	out := make(map[string]string, len(source))
	for key, value := range source {
		out[key] = value
	}
	return out
}
