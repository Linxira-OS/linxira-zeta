// SPDX-License-Identifier: Apache-2.0

package main

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// ambientHomeEnv builds the pre-override environment the trial inherits. Only the
// platform home variable is set, mirroring os.Environ() on a normal login.
func ambientHomeEnv(home string) []string {
	env := []string{"PATH=/usr/bin"}
	if runtime.GOOS == "windows" {
		return append(env, "USERPROFILE="+home)
	}
	return append(env, "HOME="+home)
}

func launchFor(profile string) backendLaunch {
	return backendLaunch{Key: "test-key", Dist: filepath.Join(profile, "dist"), Profile: profile}
}

func TestBuildBackendEnvDefaultsToSharedUserAgentDir(t *testing.T) {
	userHome := t.TempDir()
	profile := t.TempDir()
	env, err := buildBackendEnv(ambientHomeEnv(userHome), launchFor(profile))
	if err != nil {
		t.Fatal(err)
	}
	if got, want := envValue(env, "ZETA_CODING_AGENT_DIR"), filepath.Join(userHome, ".zeta", "agent"); got != want {
		t.Fatalf("ZETA_CODING_AGENT_DIR = %q, want %q", got, want)
	}
}

func TestBuildBackendEnvAgentDirOverrideWins(t *testing.T) {
	userHome := t.TempDir()
	profile := t.TempDir()
	isolated := filepath.Join(userHome, "isolated-agent")
	launch := launchFor(profile)
	launch.AgentDir = "  " + isolated + "  "
	env, err := buildBackendEnv(ambientHomeEnv(userHome), launch)
	if err != nil {
		t.Fatal(err)
	}
	if got := envValue(env, "ZETA_CODING_AGENT_DIR"); got != isolated {
		t.Fatalf("ZETA_CODING_AGENT_DIR = %q, want %q", got, isolated)
	}
}

func TestBuildBackendEnvExportsCLI(t *testing.T) {
	userHome := t.TempDir()
	profile := t.TempDir()
	cli := filepath.Join(userHome, "bin", "zetacode.exe")
	base := append(ambientHomeEnv(userHome), "ZETACODE_PATH="+filepath.Join(userHome, "old", "zetacode.exe"))
	launch := launchFor(profile)
	launch.CLI = cli
	env, err := buildBackendEnv(base, launch)
	if err != nil {
		t.Fatal(err)
	}
	if got := envValue(env, "ZETACODE_PATH"); got != cli {
		t.Fatalf("ZETACODE_PATH = %q, want %q", got, cli)
	}
	count := 0
	for _, entry := range env {
		if strings.HasPrefix(strings.ToUpper(entry), "ZETACODE_PATH=") {
			count++
		}
	}
	if count != 1 {
		t.Fatalf("environment carries %d ZETACODE_PATH entries, want 1", count)
	}

	// Honoring an inherited ZETACODE_PATH keeps the npm CLI choice explicit in dev.
	inherited := backendLaunch{Key: "test-key", Dist: filepath.Join(profile, "dist"), Profile: profile}
	env, err = buildBackendEnv(base, inherited)
	if err != nil {
		t.Fatal(err)
	}
	if got := envValue(env, "ZETACODE_PATH"); got != filepath.Join(userHome, "old", "zetacode.exe") {
		t.Fatalf("inherited ZETACODE_PATH = %q", got)
	}
}

func TestBuildBackendEnvProfileHomeDoesNotMoveAgentDir(t *testing.T) {
	userHome := t.TempDir()
	profile := t.TempDir()
	env, err := buildBackendEnv(ambientHomeEnv(userHome), launchFor(profile))
	if err != nil {
		t.Fatal(err)
	}
	profileHome := filepath.Join(profile, "home")
	if got := envValue(env, "HOME"); got != profileHome {
		t.Fatalf("HOME = %q, want the trial profile home %q", got, profileHome)
	}
	if got := envValue(env, "USERPROFILE"); got != profileHome {
		t.Fatalf("USERPROFILE = %q, want the trial profile home %q", got, profileHome)
	}
	agentDir := envValue(env, "ZETA_CODING_AGENT_DIR")
	if agentDir != filepath.Join(userHome, ".zeta", "agent") {
		t.Fatalf("agent dir = %q, want the user store outside the profile", agentDir)
	}
	if strings.HasPrefix(agentDir, profile) {
		t.Fatalf("agent dir %q leaked into the trial profile", agentDir)
	}
}

func TestBuildBackendEnvReadsAmbientProcessHome(t *testing.T) {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		t.Skip("no user home directory in this environment")
	}
	env, err := buildBackendEnv(os.Environ(), launchFor(t.TempDir()))
	if err != nil {
		t.Fatal(err)
	}
	if got, want := envValue(env, "ZETA_CODING_AGENT_DIR"), filepath.Join(home, ".zeta", "agent"); got != want {
		t.Fatalf("ZETA_CODING_AGENT_DIR = %q, want the real user store %q", got, want)
	}
}
