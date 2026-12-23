// SPDX-License-Identifier: Apache-2.0

package shell

import (
	"path/filepath"
	"testing"
)

func TestPreviewHeaderPathShowsShellRootNameAndParent(t *testing.T) {
	root := filepath.Join(t.TempDir(), "temp", "mg16-welcome", "home")
	label, parent := previewHeaderPath(root)
	if label != "home" {
		t.Fatalf("root label = %q, want home", label)
	}
	if parent != filepath.Dir(root) {
		t.Fatalf("root parent = %q, want %q", parent, filepath.Dir(root))
	}
	if label == "." || parent == "." {
		t.Fatalf("root header must not collapse to a dot: label=%q parent=%q", label, parent)
	}

	child := filepath.Join(root, "AppData", "Roaming")
	label, parent = previewHeaderPath(child)
	if label != "Roaming" {
		t.Fatalf("child label = %q, want Roaming", label)
	}
	if parent != filepath.Dir(child) {
		t.Fatalf("child parent = %q, want %q", parent, filepath.Dir(child))
	}

	label, parent = previewHeaderPath(root + string(filepath.Separator))
	if label != "home" || parent != filepath.Dir(root) {
		t.Fatalf("trailing separator path = %q/%q", label, parent)
	}
}
