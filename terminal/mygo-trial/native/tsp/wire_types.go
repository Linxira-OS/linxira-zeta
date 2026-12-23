// SPDX-License-Identifier: Apache-2.0

package tsp

import "encoding/json"

// SurfaceInputFeature is the feature both peers advertise when they support
// addressed surface input events (`key`, `paste`, range edits) instead of raw
// pty key bytes.
const SurfaceInputFeature = "zeta-input"

// AnnotateFeature is the hello feature that asks the guest to route image
// annotation actions to the terminal's annotator.
const AnnotateFeature = "annotate"

// CellSize is the terminal cell size in CSS pixels, reported in hello and
// resize events.
type CellSize struct {
	W float64 `json:"w"`
	H float64 `json:"h"`
}

type helloReply struct {
	R            string   `json:"r"`
	V            int      `json:"v"`
	Term         string   `json:"term"`
	Ver          string   `json:"ver"`
	Kinds        []string `json:"kinds"`
	Features     []string `json:"features"`
	APC          int      `json:"apc"`
	Credits      int      `json:"credits"`
	Cols         int      `json:"cols"`
	Cell         CellSize `json:"cell"`
	Dark         bool     `json:"dark"`
	ReduceMotion bool     `json:"reduceMotion"`
	Hour12       bool     `json:"hour12"`
}

type blobsReply struct {
	R    string   `json:"r"`
	Have []string `json:"have"`
}

type resizeEvent struct {
	Ev   string    `json:"ev"`
	Cols int       `json:"cols"`
	Cell *CellSize `json:"cell,omitempty"`
}

type themeEvent struct {
	Ev   string `json:"ev"`
	Dark bool   `json:"dark"`
}

type motionEvent struct {
	Ev     string `json:"ev"`
	Reduce bool   `json:"reduce"`
}

type visibleEvent struct {
	Ev      string `json:"ev"`
	Visible bool   `json:"visible"`
}

type featuresEvent struct {
	Ev       string   `json:"ev"`
	Features []string `json:"features"`
}

type ackEvent struct {
	Ev string  `json:"ev"`
	Sf string  `json:"sf"`
	S  float64 `json:"s"`
}

type errorEvent struct {
	Ev  string  `json:"ev"`
	Sf  string  `json:"sf"`
	S   float64 `json:"s"`
	Msg string  `json:"msg"`
	Op  *int    `json:"op,omitempty"`
}

type goneEvent struct {
	Ev  string   `json:"ev"`
	Sf  string   `json:"sf"`
	IDs []string `json:"ids"`
}

type keyEvent struct {
	Ev  string `json:"ev"`
	Sf  string `json:"sf"`
	Seq string `json:"seq"`
}

// MarshalJSON encodes Event as one flat wire object. Known Event fields are
// written with the same omitempty rules as the struct tags; Fields carries
// forward-compatible or renderer-specific wire fields (for example sf, seq,
// collapsed, open, selection, mode). Known fields win on key collisions.
func (e Event) MarshalJSON() ([]byte, error) {
	out := make(map[string]any, 20+len(e.Fields))
	for key, value := range e.Fields {
		out[key] = value
	}
	out["ev"] = e.Ev
	if e.ID != "" {
		out["id"] = e.ID
	}
	if e.Item != "" {
		out["item"] = e.Item
	}
	if e.Act != "" {
		out["act"] = e.Act
	}
	if e.Value != nil {
		out["value"] = e.Value
	}
	if e.Text != "" {
		out["text"] = e.Text
	}
	if e.Cursor != nil {
		out["cursor"] = *e.Cursor
	}
	if e.Anchor != nil {
		out["anchor"] = *e.Anchor
	}
	if e.From != nil {
		out["from"] = *e.From
	}
	if e.To != nil {
		out["to"] = *e.To
	}
	if e.Len != nil {
		out["len"] = *e.Len
	}
	if e.On != nil {
		out["on"] = *e.On
	}
	if e.Checked != nil {
		out["checked"] = *e.Checked
	}
	if e.Name != "" {
		out["name"] = e.Name
	}
	if len(e.Mods) > 0 {
		out["mods"] = e.Mods
	}
	return json.Marshal(out)
}
