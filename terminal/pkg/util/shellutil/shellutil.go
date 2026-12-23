// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
// Zeta modification; see terminal/ZETA-MODIFICATIONS.md.

package shellutil

import (
	"context"
	_ "embed"
	"fmt"
	"log"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/wavetermdev/waveterm/pkg/util/envutil"
	"github.com/wavetermdev/waveterm/pkg/util/utilfn"
	"github.com/wavetermdev/waveterm/pkg/utilds"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wconfig"
)

var (
	//go:embed shellintegration/zsh_zprofile.sh
	ZshStartup_Zprofile string

	//go:embed shellintegration/zsh_zshrc.sh
	ZshStartup_Zshrc string

	//go:embed shellintegration/zsh_zlogin.sh
	ZshStartup_Zlogin string

	//go:embed shellintegration/zsh_zshenv.sh
	ZshStartup_Zshenv string

	//go:embed shellintegration/bash_bashrc.sh
	BashStartup_Bashrc string

	//go:embed shellintegration/bash_preexec.sh
	BashStartup_Preexec string

	//go:embed shellintegration/fish_wavefish.sh
	FishStartup_Wavefish string

	//go:embed shellintegration/pwsh_wavepwsh.sh
	PwshStartup_wavepwsh string

	//go:embed shellintegration/nu_config.nu
	NuStartup_Config string

	ZshExtendedHistoryPattern = regexp.MustCompile(`^: [0-9]+:`)
)

const DefaultTermType = "xterm-256color"
const DefaultTermRows = 24
const DefaultTermCols = 80

var cachedMacUserShell string
var macUserShellOnce = &sync.Once{}
var userShellRegexp = regexp.MustCompile(`^UserShell: (.*)$`)

var gitBashCache = utilds.MakeSyncCache(findInstalledGitBash)

const DefaultShellPath = "/bin/bash"

const (
	ShellType_bash    = "bash"
	ShellType_zsh     = "zsh"
	ShellType_fish    = "fish"
	ShellType_nushell = "nushell"
	ShellType_pwsh    = "pwsh"
	ShellType_unknown = "unknown"
)

const (
	// there must be no spaces in these integration dir paths
	ZshIntegrationDir  = "shell/zsh"
	BashIntegrationDir = "shell/bash"
	PwshIntegrationDir = "shell/pwsh"
	FishIntegrationDir = "shell/fish"
	NuIntegrationDir   = "shell/nu"
	WaveHomeBinDir     = "bin"
	ZshHistoryFileName = ".zsh_history"
)

// resolveLocalShellPath returns the shell Zeta should launch locally. Nushell
// wins when it is installed; otherwise the user's login shell (Bash, Fish,
// Zsh, ...) is used untouched. This does not change the system login shell.
func resolveLocalShellPath(nuPath string, loginShellPath string, defaultShellPath string) string {
	if nuPath != "" {
		return nuPath
	}
	if loginShellPath != "" {
		return loginShellPath
	}
	return defaultShellPath
}

func DetectLocalShellPath() string {
	if runtime.GOOS == "windows" {
		// Zeta policy: Nushell first, then PowerShell 7+ only. Never fall back
		// to Windows PowerShell 5.1 or cmd.exe; callers show an install prompt.
		if nuPath, lpErr := exec.LookPath("nu"); lpErr == nil {
			return nuPath
		}
		if pwshPath, lpErr := exec.LookPath("pwsh"); lpErr == nil {
			if major, verErr := pwshMajorVersion(pwshPath); verErr == nil && major >= 7 {
				return pwshPath
			}
		}
		return ""
	}
	nuPath, _ := exec.LookPath("nu")
	loginShellPath := GetMacUserShell()
	if loginShellPath == "" {
		loginShellPath = os.Getenv("SHELL")
	}
	return resolveLocalShellPath(nuPath, loginShellPath, DefaultShellPath)
}

func pwshMajorVersion(shellPath string) (int, error) {
	version, err := getShellVersion(shellPath, ShellType_pwsh)
	if err != nil {
		return 0, err
	}
	var major int
	if _, err := fmt.Sscanf(version, "%d", &major); err != nil {
		return 0, fmt.Errorf("invalid PowerShell version %q: %w", version, err)
	}
	return major, nil
}

// IsLegacyWindowsPowerShell reports the unsupported Windows PowerShell 5.1
// executable. The supported PowerShell is pwsh (7+).
func IsLegacyWindowsPowerShell(shellPath string) bool {
	base := strings.ToLower(filepath.Base(shellPath))
	return base == "powershell.exe" || base == "powershell"
}

func GetMacUserShell() string {
	if runtime.GOOS != "darwin" {
		return ""
	}
	macUserShellOnce.Do(func() {
		cachedMacUserShell = internalMacUserShell()
	})
	return cachedMacUserShell
}

// dscl . -read /Users/[username] UserShell
// defaults to /bin/bash
func internalMacUserShell() string {
	osUser, err := user.Current()
	if err != nil {
		return DefaultShellPath
	}
	ctx, cancelFn := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancelFn()
	userStr := "/Users/" + osUser.Username
	out, err := exec.CommandContext(ctx, "dscl", ".", "-read", userStr, "UserShell").CombinedOutput()
	if err != nil {
		return DefaultShellPath
	}
	outStr := strings.TrimSpace(string(out))
	m := userShellRegexp.FindStringSubmatch(outStr)
	if m == nil {
		return DefaultShellPath
	}
	return m[1]
}

func hasDirPart(dir string, part string) bool {
	dir = filepath.Clean(dir)
	part = strings.ToLower(part)
	for {
		base := strings.ToLower(filepath.Base(dir))
		if base == part {
			return true
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			break
		}
		dir = parent
	}
	return false
}

func FindGitBash(config *wconfig.FullConfigType, rescan bool) string {
	if runtime.GOOS != "windows" {
		return ""
	}

	if config != nil && config.Settings.TermGitBashPath != "" {
		return config.Settings.TermGitBashPath
	}

	path, _ := gitBashCache.Get(rescan)
	return path
}

func findInstalledGitBash() (string, error) {
	// Try PATH first (skip system32, and only accept if in a Git directory)
	pathEnv := os.Getenv("PATH")
	pathDirs := filepath.SplitList(pathEnv)
	for _, dir := range pathDirs {
		dir = strings.Trim(dir, `"`)
		if hasDirPart(dir, "system32") {
			continue
		}
		if !hasDirPart(dir, "git") {
			continue
		}
		bashPath := filepath.Join(dir, "bash.exe")
		if _, err := os.Stat(bashPath); err == nil {
			return bashPath, nil
		}
	}

	// Try scoop location
	userProfile := os.Getenv("USERPROFILE")
	if userProfile != "" {
		scoopPath := filepath.Join(userProfile, "scoop", "apps", "git", "current", "bin", "bash.exe")
		if _, err := os.Stat(scoopPath); err == nil {
			return scoopPath, nil
		}
	}

	// Try LocalAppData\programs\git\bin
	localAppData := os.Getenv("LOCALAPPDATA")
	if localAppData != "" {
		localPath := filepath.Join(localAppData, "programs", "git", "bin", "bash.exe")
		if _, err := os.Stat(localPath); err == nil {
			return localPath, nil
		}
	}

	// Try C:\Program Files\Git\bin
	programFilesPath := filepath.Join("C:\\", "Program Files", "Git", "bin", "bash.exe")
	if _, err := os.Stat(programFilesPath); err == nil {
		return programFilesPath, nil
	}

	return "", nil
}

func DefaultTermSize() waveobj.TermSize {
	return waveobj.TermSize{Rows: DefaultTermRows, Cols: DefaultTermCols}
}

const (
	AgentRendererTui = "tui"
	AgentRendererTsp = "tsp"
)

// NormalizeAgentRenderer maps a configured agent renderer onto the two
// supported modes. TSP is the only opt-in value (`agent:renderer: "tsp"`);
// an unset or unknown value selects the TUI.
func NormalizeAgentRenderer(renderer string) string {
	if renderer == AgentRendererTsp {
		return AgentRendererTsp
	}
	return AgentRendererTui
}

// AgentRenderer returns the configured agent renderer, normalized.
func AgentRenderer() string {
	return NormalizeAgentRenderer(wconfig.GetWatcher().GetFullConfig().Settings.AgentRenderer)
}

// TerminalEnvVars returns the environment contract a Zeta Terminal pane
// exports to its guest. Both launch paths use it: WaveshellLocalEnvVars for
// the PTY, and the blockcontroller swap token for login shells (including
// SSH/WSL/durable guests).
//
// The renderer signals are derived together so they never contradict:
//
//   - TUI: PI_TUI_NATIVE=0 (pi-tui/zetacode), ZETA_AGENT_RENDERER=tui, and
//     TSP_ENABLE=0. TSP_ENABLE is the opt-out the TSP SDKs honor, so a generic
//     Go/Python/Rust/TypeScript SDK guest never probes or opens a TSP surface.
//   - TSP: PI_TUI_NATIVE=1, ZETA_AGENT_RENDERER=tsp, and TSP_ENABLE=1. Every
//     SDK treats TSP_ENABLE=1 like unset; setting it overrides a stale
//     TSP_ENABLE=0 inherited from an enclosing TUI pane.
//
// TERM_PROGRAM=zetaterm identifies the pane but never enables TSP by itself.
// termType, when non-empty, is exported as TERM; swap tokens pass "" so the
// PTY keeps ownership of TERM.
func TerminalEnvVars(termType string, renderer string) map[string]string {
	rtn := map[string]string{
		"TERM_PROGRAM":         "zetaterm",
		"TERM_PROGRAM_VERSION": wavebase.WaveVersion,
		"ZETA_TERMINAL":        "1",
	}
	if endpoint, ok := os.LookupEnv("ZETA_TERMINAL_CDP_URL"); ok {
		if endpoint = strings.TrimSpace(endpoint); endpoint != "" {
			rtn["ZETA_BROWSER_CDP_URL"] = endpoint
		}
	} else {
		// Electron always starts Chromium with remote debugging on 43155.
		// The native MyGo host sets ZETA_TERMINAL_CDP_URL explicitly (empty on
		// Linux WebKitGTK) so an unreachable internal endpoint is never exported.
		rtn["ZETA_BROWSER_CDP_URL"] = "http://127.0.0.1:43155"
	}
	if termType != "" {
		rtn["TERM"] = termType
	}
	switch NormalizeAgentRenderer(renderer) {
	case AgentRendererTsp:
		rtn["PI_TUI_NATIVE"] = "1"
		rtn["ZETA_AGENT_RENDERER"] = AgentRendererTsp
		rtn["TSP_ENABLE"] = "1"
	default:
		rtn["PI_TUI_NATIVE"] = "0"
		rtn["ZETA_AGENT_RENDERER"] = AgentRendererTui
		rtn["TSP_ENABLE"] = "0"
	}
	return rtn
}

// WaveshellLocalEnvVars returns the environment for a shell launched by
// waveshell. The pane contract comes from TerminalEnvVars; the WAVETERM_*
// values describe this waveshell install.
func WaveshellLocalEnvVars(termType string) map[string]string {
	rtn := TerminalEnvVars(termType, AgentRenderer())
	if os.Getenv("COLORTERM") == "" {
		rtn["COLORTERM"] = "truecolor"
	}
	rtn["WAVETERM"], _ = os.Executable()
	rtn["WAVETERM_VERSION"] = wavebase.WaveVersion
	rtn["WAVETERM_WSHBINDIR"] = filepath.Join(wavebase.GetWaveDataDir(), WaveHomeBinDir)
	return rtn
}

func UpdateCmdEnv(cmd *exec.Cmd, envVars map[string]string) {
	if len(envVars) == 0 {
		return
	}
	found := make(map[string]bool)
	var newEnv []string
	for _, envStr := range cmd.Env {
		envKey := GetEnvStrKey(envStr)
		newEnvVal, ok := envVars[envKey]
		if ok {
			found[envKey] = true
			if newEnvVal != "" {
				newEnv = append(newEnv, envKey+"="+newEnvVal)
			}
		} else {
			newEnv = append(newEnv, envStr)
		}
	}
	for envKey, envVal := range envVars {
		if found[envKey] {
			continue
		}
		newEnv = append(newEnv, envKey+"="+envVal)
	}
	cmd.Env = newEnv
}

func GetEnvStrKey(envStr string) string {
	eqIdx := strings.Index(envStr, "=")
	if eqIdx == -1 {
		return envStr
	}
	return envStr[0:eqIdx]
}

var initStartupFilesOnce = &sync.Once{}

// in a Once block so it can be called multiple times
// we run it at startup, but also before launching local shells so we know everything is initialized before starting the shell
func InitCustomShellStartupFiles() error {
	var err error
	initStartupFilesOnce.Do(func() {
		err = initCustomShellStartupFilesInternal()
	})
	return err
}

func GetLocalBashRcFileOverride() string {
	return filepath.Join(wavebase.GetWaveDataDir(), BashIntegrationDir, ".bashrc")
}

func GetLocalWaveFishFilePath() string {
	return filepath.Join(wavebase.GetWaveDataDir(), FishIntegrationDir, "wave.fish")
}

func GetLocalWavePowershellEnv() string {
	return filepath.Join(wavebase.GetWaveDataDir(), PwshIntegrationDir, "wavepwsh.ps1")
}

func GetLocalZshZDotDir() string {
	return filepath.Join(wavebase.GetWaveDataDir(), ZshIntegrationDir)
}

func GetLocalNuConfigPath() string {
	return filepath.Join(wavebase.GetWaveDataDir(), NuIntegrationDir, "config.nu")
}

// getNuUserConfigPath returns the user's normal Nushell config when it exists.
// Nu resolves `source` arguments at parse time, so the generated Zeta config
// must contain a literal path that exists when Nu starts rather than a runtime
// lookup such as $nu.default-config-dir.
func getNuUserConfigPath() string {
	configDir, err := os.UserConfigDir()
	if err != nil {
		return ""
	}
	configPath := filepath.Join(configDir, "nushell", "config.nu")
	info, err := os.Stat(configPath)
	if err != nil || info.IsDir() {
		return ""
	}
	return configPath
}

// ensureNuUserConfig returns a path the generated Nu config can `source`. When
// the user has no config, a generated empty file is used so the parse-time
// source always has a real target (Nu rejects non-existent paths at parse time).
func ensureNuUserConfig(nuDir string, userConfigPath string) (string, error) {
	if userConfigPath != "" {
		return userConfigPath, nil
	}
	emptyConfigPath := filepath.Join(nuDir, "empty_user_config.nu")
	if err := os.WriteFile(emptyConfigPath, []byte{}, 0644); err != nil {
		return "", fmt.Errorf("error writing empty Nu user config: %w", err)
	}
	return emptyConfigPath, nil
}

func HasWaveZshHistory() (bool, int64) {
	zshDir := GetLocalZshZDotDir()
	historyFile := filepath.Join(zshDir, ZshHistoryFileName)
	fileInfo, err := os.Stat(historyFile)
	if err != nil {
		return false, 0
	}
	return true, fileInfo.Size()
}

func IsExtendedZshHistoryFile(fileName string) (bool, error) {
	file, err := os.Open(fileName)
	if err != nil {
		if os.IsNotExist(err) {
			return false, nil
		}
		return false, err
	}
	defer file.Close()

	buf := make([]byte, 1024)
	n, err := file.Read(buf)
	if err != nil {
		return false, err
	}

	content := string(buf[:n])
	lines := strings.Split(content, "\n")

	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		return ZshExtendedHistoryPattern.MatchString(line), nil
	}

	return false, nil
}

func GetLocalWshBinaryPath(version string, goos string, goarch string) (string, error) {
	ext := ""
	if goarch == "amd64" {
		goarch = "x64"
	}
	if goarch == "aarch64" {
		goarch = "arm64"
	}
	if goos == "windows" {
		ext = ".exe"
	}
	if !wavebase.SupportedWshBinaries[fmt.Sprintf("%s-%s", goos, goarch)] {
		return "", fmt.Errorf("unsupported wsh platform: %s-%s", goos, goarch)
	}
	baseName := fmt.Sprintf("wsh-%s-%s.%s%s", version, goos, goarch, ext)
	return filepath.Join(wavebase.GetWaveAppBinPath(), baseName), nil
}

// absWshBinDir must be an absolute, expanded path (no ~ or $HOME, etc.)
// it will be hard-quoted appropriately for the shell
func InitRcFiles(waveHome string, absWshBinDir string) error {
	// ensure directories exist
	zshDir := filepath.Join(waveHome, ZshIntegrationDir)
	err := wavebase.CacheEnsureDir(zshDir, ZshIntegrationDir, 0755, ZshIntegrationDir)
	if err != nil {
		return err
	}
	bashDir := filepath.Join(waveHome, BashIntegrationDir)
	err = wavebase.CacheEnsureDir(bashDir, BashIntegrationDir, 0755, BashIntegrationDir)
	if err != nil {
		return err
	}
	fishDir := filepath.Join(waveHome, FishIntegrationDir)
	err = wavebase.CacheEnsureDir(fishDir, FishIntegrationDir, 0755, FishIntegrationDir)
	if err != nil {
		return err
	}
	pwshDir := filepath.Join(waveHome, PwshIntegrationDir)
	err = wavebase.CacheEnsureDir(pwshDir, PwshIntegrationDir, 0755, PwshIntegrationDir)
	if err != nil {
		return err
	}
	nuDir := filepath.Join(waveHome, NuIntegrationDir)
	err = wavebase.CacheEnsureDir(nuDir, NuIntegrationDir, 0755, NuIntegrationDir)
	if err != nil {
		return err
	}

	nuUserConfigPath, err := ensureNuUserConfig(nuDir, getNuUserConfigPath())
	if err != nil {
		return err
	}

	var pathSep string
	if runtime.GOOS == "windows" {
		pathSep = ";"
	} else {
		pathSep = ":"
	}
	params := map[string]string{
		"WSHBINDIR":      HardQuote(absWshBinDir),
		"WSHBINDIR_PWSH": HardQuotePowerShell(absWshBinDir),
		"WSHBINDIR_NU":   HardQuoteNu(absWshBinDir),
		"PATHSEP":        pathSep,
		"NUUSERCONFIG":   HardQuoteNu(nuUserConfigPath),
	}

	// write files to directory
	err = utilfn.WriteTemplateToFile(filepath.Join(zshDir, ".zprofile"), ZshStartup_Zprofile, params)
	if err != nil {
		return fmt.Errorf("error writing zsh-integration .zprofile: %v", err)
	}
	err = utilfn.WriteTemplateToFile(filepath.Join(zshDir, ".zshrc"), ZshStartup_Zshrc, params)
	if err != nil {
		return fmt.Errorf("error writing zsh-integration .zshrc: %v", err)
	}
	err = utilfn.WriteTemplateToFile(filepath.Join(zshDir, ".zlogin"), ZshStartup_Zlogin, params)
	if err != nil {
		return fmt.Errorf("error writing zsh-integration .zlogin: %v", err)
	}
	err = utilfn.WriteTemplateToFile(filepath.Join(zshDir, ".zshenv"), ZshStartup_Zshenv, params)
	if err != nil {
		return fmt.Errorf("error writing zsh-integration .zshenv: %v", err)
	}
	err = utilfn.WriteTemplateToFile(filepath.Join(bashDir, ".bashrc"), BashStartup_Bashrc, params)
	if err != nil {
		return fmt.Errorf("error writing bash-integration .bashrc: %v", err)
	}
	err = os.WriteFile(filepath.Join(bashDir, "bash_preexec.sh"), []byte(BashStartup_Preexec), 0644)
	if err != nil {
		return fmt.Errorf("error writing bash-integration bash_preexec.sh: %v", err)
	}
	err = utilfn.WriteTemplateToFile(filepath.Join(fishDir, "wave.fish"), FishStartup_Wavefish, params)
	if err != nil {
		return fmt.Errorf("error writing fish-integration wave.fish: %v", err)
	}
	err = utilfn.WriteTemplateToFile(filepath.Join(pwshDir, "wavepwsh.ps1"), PwshStartup_wavepwsh, params)
	if err != nil {
		return fmt.Errorf("error writing pwsh-integration wavepwsh.ps1: %v", err)
	}
	err = utilfn.WriteTemplateToFile(filepath.Join(nuDir, "config.nu"), NuStartup_Config, params)
	if err != nil {
		return fmt.Errorf("error writing nu-integration config.nu: %v", err)
	}

	return nil
}

func initCustomShellStartupFilesInternal() error {
	log.Printf("initializing wsh and shell startup files\n")
	waveDataHome := wavebase.GetWaveDataDir()
	binDir := filepath.Join(waveDataHome, WaveHomeBinDir)
	err := InitRcFiles(waveDataHome, binDir)
	if err != nil {
		return err
	}

	err = wavebase.CacheEnsureDir(binDir, WaveHomeBinDir, 0755, WaveHomeBinDir)
	if err != nil {
		return err
	}

	// copy the correct binary to bin
	wshFullPath, err := GetLocalWshBinaryPath(wavebase.WaveVersion, runtime.GOOS, runtime.GOARCH)
	if err != nil {
		log.Printf("error (non-fatal), could not resolve wsh binary path: %v\n", err)
	}
	if _, err := os.Stat(wshFullPath); err != nil {
		log.Printf("error (non-fatal), could not resolve wsh binary %q: %v\n", wshFullPath, err)
		return nil
	}
	wshDstPath := filepath.Join(binDir, "wsh")
	if runtime.GOOS == "windows" {
		wshDstPath = wshDstPath + ".exe"
	}
	err = utilfn.AtomicRenameCopy(wshDstPath, wshFullPath, 0755)
	if err != nil {
		return fmt.Errorf("error copying wsh binary to bin: %v", err)
	}
	wshBaseName := filepath.Base(wshFullPath)
	log.Printf("wsh binary successfully copied from %q to %q\n", wshBaseName, wshDstPath)
	return nil
}

func GetShellTypeFromShellPath(shellPath string) string {
	shellBase := strings.ToLower(filepath.Base(shellPath))
	if shellBase == "nu" || shellBase == "nu.exe" {
		return ShellType_nushell
	}
	if strings.Contains(shellBase, "bash") {
		return ShellType_bash
	}
	if strings.Contains(shellBase, "zsh") {
		return ShellType_zsh
	}
	if strings.Contains(shellBase, "fish") {
		return ShellType_fish
	}
	if strings.Contains(shellBase, "pwsh") || strings.Contains(shellBase, "powershell") {
		return ShellType_pwsh
	}
	return ShellType_unknown
}

var (
	bashVersionRegexp    = regexp.MustCompile(`\bversion\s+(\d+\.\d+)`)
	zshVersionRegexp     = regexp.MustCompile(`\bzsh\s+(\d+\.\d+)`)
	fishVersionRegexp    = regexp.MustCompile(`\bversion\s+(\d+\.\d+)`)
	nushellVersionRegexp = regexp.MustCompile(`^(\d+\.\d+\.\d+)`)
	pwshVersionRegexp    = regexp.MustCompile(`(?:PowerShell\s+)?(\d+\.\d+)`)
)

func DetectShellTypeAndVersion() (string, string, error) {
	shellPath := DetectLocalShellPath()
	return DetectShellTypeAndVersionFromPath(shellPath)
}

func DetectShellTypeAndVersionFromPath(shellPath string) (string, string, error) {
	shellType := GetShellTypeFromShellPath(shellPath)
	if shellType == ShellType_unknown {
		return shellType, "", fmt.Errorf("unknown shell type: %s", shellPath)
	}

	shellBase := strings.ToLower(filepath.Base(shellPath))
	if shellType == ShellType_pwsh && strings.Contains(shellBase, "powershell") && !strings.Contains(shellBase, "pwsh") {
		return "powershell", "", nil
	}

	version, err := getShellVersion(shellPath, shellType)
	if err != nil {
		return shellType, "", err
	}

	return shellType, version, nil
}

func getShellVersion(shellPath string, shellType string) (string, error) {
	ctx, cancelFn := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancelFn()

	var cmd *exec.Cmd
	var versionRegex *regexp.Regexp

	switch shellType {
	case ShellType_bash:
		cmd = exec.CommandContext(ctx, shellPath, "--version")
		versionRegex = bashVersionRegexp
	case ShellType_zsh:
		cmd = exec.CommandContext(ctx, shellPath, "--version")
		versionRegex = zshVersionRegexp
	case ShellType_fish:
		cmd = exec.CommandContext(ctx, shellPath, "--version")
		versionRegex = fishVersionRegexp
	case ShellType_nushell:
		cmd = exec.CommandContext(ctx, shellPath, "--version")
		versionRegex = nushellVersionRegexp
	case ShellType_pwsh:
		cmd = exec.CommandContext(ctx, shellPath, "--version")
		versionRegex = pwshVersionRegexp
	default:
		return "", fmt.Errorf("unsupported shell type: %s", shellType)
	}

	output, err := cmd.CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("failed to get version for %s: %w", shellType, err)
	}

	outputStr := strings.TrimSpace(string(output))
	matches := versionRegex.FindStringSubmatch(outputStr)
	if len(matches) < 2 {
		return "", fmt.Errorf("failed to parse version from output: %q", outputStr)
	}

	return matches[1], nil
}

func FixupWaveZshHistory() error {
	if runtime.GOOS != "darwin" {
		return nil
	}

	hasHistory, size := HasWaveZshHistory()
	if !hasHistory {
		return nil
	}

	zshDir := GetLocalZshZDotDir()
	waveHistFile := filepath.Join(zshDir, ZshHistoryFileName)

	if size == 0 {
		err := os.Remove(waveHistFile)
		if err != nil {
			log.Printf("error removing wave zsh history file %s: %v\n", waveHistFile, err)
		}
		return nil
	}

	log.Printf("merging wave zsh history %s into ~/.zsh_history\n", waveHistFile)

	homeDir, err := os.UserHomeDir()
	if err != nil {
		return fmt.Errorf("error getting home directory: %w", err)
	}
	realHistFile := filepath.Join(homeDir, ".zsh_history")

	isExtended, err := IsExtendedZshHistoryFile(realHistFile)
	if err != nil {
		return fmt.Errorf("error checking if history is extended: %w", err)
	}

	hasExtendedStr := "false"
	if isExtended {
		hasExtendedStr = "true"
	}

	quotedWaveHistFile := utilfn.ShellQuote(waveHistFile, true, -1)

	script := fmt.Sprintf(`
		HISTFILE=~/.zsh_history
		HISTSIZE=999999
		SAVEHIST=999999
		has_extended_history=%s
		[[ $has_extended_history == true ]] && setopt EXTENDED_HISTORY
		fc -RI
		fc -RI %s
		fc -W
	`, hasExtendedStr, quotedWaveHistFile)

	ctx, cancelFn := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelFn()

	cmd := exec.CommandContext(ctx, "zsh", "-f", "-i", "-c", script)
	cmd.Stdin = nil
	envStr := envutil.SliceToEnv(os.Environ())
	envStr = envutil.RmEnv(envStr, "ZDOTDIR")
	cmd.Env = envutil.EnvToSlice(envStr)
	output, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("error executing zsh history fixup script: %w, output: %s", err, string(output))
	}

	err = os.Remove(waveHistFile)
	if err != nil {
		log.Printf("error removing wave zsh history file %s: %v\n", waveHistFile, err)
	}
	log.Printf("successfully merged wave zsh history %s into ~/.zsh_history\n", waveHistFile)

	return nil
}

func GetTerminalResetSeq() string {
	resetSeq := "\x1b[0m"             // reset attributes
	resetSeq += "\x1b[?25h"           // show cursor
	resetSeq += "\x1b[?1l"            // normal cursor keys
	resetSeq += "\x1b[?7h"            // wraparound on
	resetSeq += "\x1b[?45l"           // reverse wraparound off
	resetSeq += "\x1b[?66l"           // application keypad off (DECNKM)
	resetSeq += "\x1b[4l"             // insert mode off (IRM)
	resetSeq += "\x1b[?9l"            // X10 mouse tracking off
	resetSeq += "\x1b[?1000l"         // disable Send Mouse X & Y on button press
	resetSeq += "\x1b[?1002l"         // disable Use Cell Motion Mouse Tracking
	resetSeq += "\x1b[?1003l"         // disable Use All Motion Mouse Tracking
	resetSeq += "\x1b[?1004l"         // disable Send FocusIn/FocusOut events
	resetSeq += "\x1b[?1006l"         // disable Enable SGR Mouse Mode
	resetSeq += "\x1b[?1007l"         // disable Enable Alternate Scroll Mode
	resetSeq += "\x1b[?2004l"         // disable bracketed paste mode
	resetSeq += "\x1b[?2026l"         // synchronized output off
	resetSeq += FormatOSC(16162, "R") // disable alternate screen mode
	return resetSeq
}

func FormatOSC(oscNum int, parts ...string) string {
	if len(parts) == 0 {
		return fmt.Sprintf("\x1b]%d\x07", oscNum)
	}
	return fmt.Sprintf("\x1b]%d;%s\x07", oscNum, strings.Join(parts, ";"))
}
