// SPDX-License-Identifier: Apache-2.0

package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

type backend struct {
	web, ws *url.URL
	key     string
	cmd     *exec.Cmd
	stdin   io.WriteCloser
	done    chan struct{}
	exitErr error
}

type endpoints struct{ web, ws *url.URL }

func parseStart(line string) (endpoints, error) {
	fields := strings.Fields(line)
	if len(fields) != 5 || fields[0] != "WAVESRV-ESTART" {
		return endpoints{}, fmt.Errorf("invalid wavesrv startup record")
	}
	ws, hasWS := strings.CutPrefix(fields[1], "ws:")
	web, hasWeb := strings.CutPrefix(fields[2], "web:")
	if !hasWS || !hasWeb {
		return endpoints{}, fmt.Errorf("missing wavesrv endpoints")
	}
	webURL, err := loopbackURL(web)
	if err != nil {
		return endpoints{}, err
	}
	wsURL, err := loopbackURL(ws)
	if err != nil {
		return endpoints{}, err
	}
	return endpoints{webURL, wsURL}, nil
}

func randomKey() string {
	var key [32]byte
	rand.Read(key[:])
	return hex.EncodeToString(key[:])
}

func startBackend(ctx context.Context, executable, dist, profile string) (*backend, error) {
	return startBackendWithAgentDir(ctx, executable, dist, profile, "")
}

// startBackendWithAgentDir starts wavesrv with the trial profile isolated. An explicit
// agentDir (the -agent-dir trial flag) points ZETA_CODING_AGENT_DIR at a session store
// the user chooses, so validating the TSP renderer can reuse real conversations
// without touching the host profile.
func startBackendWithAgentDir(ctx context.Context, executable, dist, profile, agentDir string) (*backend, error) {
	dataDir := filepath.Join(profile, "data")
	// wavesrv binds a pathname Unix socket on both Linux and Windows.
	if len(filepath.Join(dataDir, "wave.sock")) >= 108 {
		return nil, fmt.Errorf("trial profile path is too long for wavesrv's local socket; choose a shorter -profile path")
	}
	b := &backend{key: randomKey(), done: make(chan struct{})}
	b.cmd = exec.Command(executable)
	hideConsole(b.cmd)
	b.cmd.Dir = filepath.Join(profile, "home")
	resolvedAgentDir := strings.TrimSpace(agentDir)
	if resolvedAgentDir == "" {
		resolvedAgentDir = filepath.Join(profile, "agent")
	}
	b.cmd.Env = append(os.Environ(),
		"WAVETERM_AUTH_KEY="+b.key,
		"WAVETERM_DATA_HOME="+dataDir,
		"WAVETERM_CONFIG_HOME="+filepath.Join(profile, "config"),
		"WAVETERM_APP_PATH="+dist, "WAVETERM_RESOURCES_PATH="+dist,
		"WAVETERM_DEV=", "WAVETERM_DEV_VITE=", "WAVETERM_ELECTRONEXECPATH=",
		"WAVETERM_NOPING=1", "HOME="+b.cmd.Dir, "USERPROFILE="+b.cmd.Dir,
		"APPDATA="+filepath.Join(profile, "appdata"), "LOCALAPPDATA="+filepath.Join(profile, "cache"),
		"XDG_CONFIG_HOME="+filepath.Join(profile, "xdg-config"), "XDG_DATA_HOME="+filepath.Join(profile, "xdg-data"),
		"XDG_CACHE_HOME="+filepath.Join(profile, "cache"), "XDG_STATE_HOME="+filepath.Join(profile, "state"),
		"ZETA_CODING_AGENT_DIR="+resolvedAgentDir, "PI_CONFIG_FILES=",
	)
	b.cmd.Stdout = os.Stderr
	var err error
	b.stdin, err = b.cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stderr, err := b.cmd.StderrPipe()
	if err != nil {
		b.stdin.Close()
		return nil, err
	}
	if err := b.cmd.Start(); err != nil {
		return nil, err
	}
	type startResult struct {
		endpoints
		err error
	}
	ready := make(chan startResult, 1)
	go func() {
		scanner := bufio.NewScanner(stderr)
		scanner.Buffer(make([]byte, 16<<10), 1<<20)
		started := false
		for scanner.Scan() {
			line := scanner.Text()
			if !started && strings.HasPrefix(line, "WAVESRV-ESTART ") {
				started = true
				ep, err := parseStart(line)
				ready <- startResult{ep, err}
				continue
			}
			log.Print(line)
		}
		if err := scanner.Err(); err != nil {
			log.Printf("wavesrv stderr: %v", err)
			stderr.Close()
		}
		b.exitErr = b.cmd.Wait()
		close(b.done)
	}()
	select {
	case result := <-ready:
		if result.err != nil {
			b.close()
			return nil, result.err
		}
		b.web, b.ws = result.web, result.ws
		return b, nil
	case <-b.done:
		return nil, fmt.Errorf("wavesrv exited before startup: %v", b.exitErr)
	case <-ctx.Done():
		b.close()
		return nil, fmt.Errorf("waiting for wavesrv: %w", ctx.Err())
	}
}

func (b *backend) close() {
	b.stdin.Close()
	timer := time.NewTimer(6 * time.Second)
	defer timer.Stop()
	select {
	case <-b.done:
	case <-timer.C:
		_ = b.cmd.Process.Kill()
		<-b.done
	}
}

type initOptions struct {
	ClientID string `json:"clientId"`
	WindowID string `json:"windowId"`
	TabID    string `json:"tabId"`
	Activate bool   `json:"activate"`
}

type serviceRequest struct {
	Service string `json:"service"`
	Method  string `json:"method"`
	Args    []any  `json:"args"`
}

func (b *backend) initialView(ctx context.Context) (opts initOptions, err error) {
	client := &http.Client{
		Transport:     &http.Transport{Proxy: nil},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	defer client.CloseIdleConnections()
	call := func(service, method string, dst any, args ...any) error {
		if args == nil {
			args = []any{}
		}
		body, err := json.Marshal(serviceRequest{service, method, args})
		if err != nil {
			return err
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, b.web.String()+"/wave/service", bytes.NewReader(body))
		if err != nil {
			return err
		}
		req.Header.Set(authKeyHeader, b.key)
		req.Header.Set("Content-Type", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			return err
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return fmt.Errorf("%s.%s: %s", service, method, resp.Status)
		}
		var reply struct {
			Data  json.RawMessage `json:"data"`
			Error string          `json:"error"`
		}
		if err := json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&reply); err != nil {
			return err
		}
		if reply.Error != "" {
			return fmt.Errorf("%s.%s: %s", service, method, reply.Error)
		}
		return json.Unmarshal(reply.Data, dst)
	}
	var c struct {
		ID        string   `json:"oid"`
		WindowIDs []string `json:"windowids"`
	}
	if err := call("client", "GetClientData", &c); err != nil {
		return opts, err
	}
	if c.ID == "" || len(c.WindowIDs) == 0 || c.WindowIDs[0] == "" {
		return opts, fmt.Errorf("wavesrv returned no workspace window")
	}
	var w struct {
		WorkspaceID string `json:"workspaceid"`
	}
	if err := call("window", "GetWindow", &w, c.WindowIDs[0]); err != nil {
		return opts, err
	}
	var ws struct {
		ActiveTabID string `json:"activetabid"`
	}
	if err := call("workspace", "GetWorkspace", &ws, w.WorkspaceID); err != nil {
		return opts, err
	}
	if ws.ActiveTabID == "" {
		return opts, fmt.Errorf("wavesrv returned no active tab")
	}
	return initOptions{c.ID, c.WindowIDs[0], ws.ActiveTabID, true}, nil
}
