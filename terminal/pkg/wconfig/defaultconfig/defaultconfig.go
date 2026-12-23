// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
// Zeta modification; see terminal/ZETA-MODIFICATIONS.md.

package defaultconfig

import "embed"

//go:embed *.json
var ConfigFS embed.FS
