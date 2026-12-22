// SPDX-License-Identifier: Apache-2.0

package sysmon

import (
	"errors"
	"io/fs"
)

// IsPermissionError reports whether err is an operating-system permission
// denial that may be resolved by running the operation elevated. Callers
// use it to offer an explicit elevation confirmation instead of treating
// the failure as a generic process error.
func IsPermissionError(err error) bool {
	if err == nil {
		return false
	}
	return errors.Is(err, fs.ErrPermission) || isPlatformPermissionError(err)
}
