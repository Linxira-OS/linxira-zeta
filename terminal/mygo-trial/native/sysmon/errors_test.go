// SPDX-License-Identifier: Apache-2.0

package sysmon

import (
	"errors"
	"fmt"
	"io/fs"
	"testing"
)

type fsPermissionError struct{}

func (fsPermissionError) Error() string { return "permission denied" }
func (fsPermissionError) Is(target error) bool {
	return target == fs.ErrPermission
}

func TestIsPermissionErrorClassification(t *testing.T) {
	if IsPermissionError(nil) {
		t.Fatal("nil is not a permission error")
	}
	if IsPermissionError(errors.New("boom")) {
		t.Fatal("generic error classified as permission error")
	}
	if !IsPermissionError(fsPermissionError{}) {
		t.Fatal("fs.ErrPermission-compatible error not classified")
	}
	wrapped := fmt.Errorf("kill process 42: %w", fsPermissionError{})
	if !IsPermissionError(wrapped) {
		t.Fatal("wrapped permission error not classified")
	}
}
