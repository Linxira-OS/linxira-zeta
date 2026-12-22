// SPDX-License-Identifier: Apache-2.0

package main

import (
	"net"
	"testing"
)

type fakeCDPPortProbe struct {
	busy             map[int]bool
	next             int
	failAllocate     bool
	allocateCalls    int
	preferredSeen    int
	availableCalled  bool
	availableChecked int
}

func (p *fakeCDPPortProbe) available(port int) bool {
	p.availableCalled = true
	p.availableChecked = port
	return !p.busy[port]
}

func (p *fakeCDPPortProbe) allocate(preferred int) (int, bool) {
	p.allocateCalls++
	p.preferredSeen = preferred
	if p.failAllocate || p.busy[preferred] {
		if p.failAllocate || p.next <= 0 {
			return 0, false
		}
		return p.next, true
	}
	return preferred, true
}

func TestNativeCDPConfigWindowsDefault(t *testing.T) {
	probe := &fakeCDPPortProbe{}
	args, endpoint := nativeCDPConfigWith("windows", "", "", probe)
	if args != "--remote-debugging-port=43155" || endpoint != "http://127.0.0.1:43155" {
		t.Fatalf("default CDP config = %q %q", args, endpoint)
	}
	if probe.preferredSeen != 43155 {
		t.Fatalf("preferred port = %d, want 43155", probe.preferredSeen)
	}
}

func TestNativeCDPConfigPreservesArgumentsAndExplicitPort(t *testing.T) {
	probe := &fakeCDPPortProbe{}
	args, endpoint := nativeCDPConfigWith("windows", "--disable-features=Foo --remote-debugging-port=9222", "", probe)
	if args != "--disable-features=Foo --remote-debugging-port=9222" {
		t.Fatalf("args = %q", args)
	}
	if endpoint != "http://127.0.0.1:9222" {
		t.Fatalf("endpoint = %q", endpoint)
	}
	if !probe.availableCalled || probe.availableChecked != 9222 {
		t.Fatalf("explicit port was not verified: %+v", probe)
	}

	args, endpoint = nativeCDPConfigWith("windows", "--remote-debugging-port 9333", "", probe)
	if args != "--remote-debugging-port 9333" || endpoint != "http://127.0.0.1:9333" {
		t.Fatalf("space-separated port = %q %q", args, endpoint)
	}

	args, endpoint = nativeCDPConfigWith("windows", "--disable-features=Foo", "", probe)
	if args != "--disable-features=Foo --remote-debugging-port=43155" {
		t.Fatalf("appended args = %q", args)
	}
	if endpoint != "http://127.0.0.1:43155" {
		t.Fatalf("endpoint = %q", endpoint)
	}
}

func TestNativeCDPConfigExplicitBusyPortIsNotAdvertised(t *testing.T) {
	probe := &fakeCDPPortProbe{busy: map[int]bool{9222: true}}
	args, endpoint := nativeCDPConfigWith("windows", "--remote-debugging-port=9222", "", probe)
	if args != "--remote-debugging-port=9222" || endpoint != "" {
		t.Fatalf("busy explicit CDP config = %q %q", args, endpoint)
	}
}

func TestNativeCDPConfigDoesNotAdvertiseEphemeralOrLinuxCDP(t *testing.T) {
	probe := &fakeCDPPortProbe{}
	args, endpoint := nativeCDPConfigWith("windows", "--remote-debugging-port=0", "", probe)
	if args != "--remote-debugging-port=0" || endpoint != "" {
		t.Fatalf("ephemeral CDP config = %q %q", args, endpoint)
	}
	if probe.allocateCalls != 0 || probe.availableCalled {
		t.Fatalf("ephemeral port should not be probed: %+v", probe)
	}
	args, endpoint = nativeCDPConfigWith("linux", "--remote-debugging-port=9222", "9333", probe)
	if args != "--remote-debugging-port=9222" || endpoint != "" {
		t.Fatalf("linux CDP config = %q %q", args, endpoint)
	}
	if probe.allocateCalls != 0 || probe.availableCalled {
		t.Fatalf("linux must not probe CDP ports: %+v", probe)
	}
}

func TestNativeCDPConfigUsesConfiguredPortAndFallsBackWhenBusy(t *testing.T) {
	probe := &fakeCDPPortProbe{}
	args, endpoint := nativeCDPConfigWith("windows", "--disable-features=Foo", "9333", probe)
	if args != "--disable-features=Foo --remote-debugging-port=9333" || endpoint != "http://127.0.0.1:9333" {
		t.Fatalf("configured CDP config = %q %q", args, endpoint)
	}
	if probe.preferredSeen != 9333 {
		t.Fatalf("configured preferred port = %d, want 9333", probe.preferredSeen)
	}

	busy := &fakeCDPPortProbe{busy: map[int]bool{9333: true}, next: 9444}
	args, endpoint = nativeCDPConfigWith("windows", "", " 9333 ", busy)
	if args != "--remote-debugging-port=9444" || endpoint != "http://127.0.0.1:9444" {
		t.Fatalf("busy configured CDP config = %q %q", args, endpoint)
	}

	args, endpoint = nativeCDPConfigWith("windows", "--disable-features=Foo", "0", &fakeCDPPortProbe{})
	if args != "--disable-features=Foo --remote-debugging-port=0" || endpoint != "" {
		t.Fatalf("configured ephemeral CDP config = %q %q", args, endpoint)
	}

	for _, invalid := range []string{"abc", "-1", "70000"} {
		fallback := &fakeCDPPortProbe{}
		args, endpoint = nativeCDPConfigWith("windows", "", invalid, fallback)
		if args != "--remote-debugging-port=43155" || endpoint != "http://127.0.0.1:43155" {
			t.Fatalf("invalid env %q config = %q %q", invalid, args, endpoint)
		}
		if fallback.preferredSeen != 43155 {
			t.Fatalf("invalid env %q preferred = %d, want 43155", invalid, fallback.preferredSeen)
		}
	}
}

func TestNativeCDPConfigProbeFailureIsNotAdvertised(t *testing.T) {
	probe := &fakeCDPPortProbe{failAllocate: true}
	args, endpoint := nativeCDPConfigWith("windows", "--disable-features=Foo", "", probe)
	if args != "--disable-features=Foo" || endpoint != "" {
		t.Fatalf("failed probe CDP config = %q %q", args, endpoint)
	}
	args, endpoint = nativeCDPConfigWith("windows", "", "", nil)
	if args != "" || endpoint != "" {
		t.Fatalf("nil probe CDP config = %q %q", args, endpoint)
	}
}

func TestLoopbackCDPPortProbeVerifiesAndAllocates(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Skipf("loopback listen unavailable: %v", err)
	}
	addr, ok := ln.Addr().(*net.TCPAddr)
	if !ok {
		_ = ln.Close()
		t.Fatal("listener has no TCP address")
	}
	probe := loopbackCDPPortProbe{}
	if probe.available(addr.Port) {
		_ = ln.Close()
		t.Fatalf("busy port %d reported available", addr.Port)
	}
	allocated, ok := probe.allocate(addr.Port)
	if !ok || allocated <= 0 || allocated == addr.Port {
		_ = ln.Close()
		t.Fatalf("allocate(%d) = %d, %v; want a different free port", addr.Port, allocated, ok)
	}
	_ = ln.Close()
	if !probe.available(addr.Port) {
		t.Fatalf("released port %d still reported busy", addr.Port)
	}
	if free, ok := probe.allocate(addr.Port); !ok || free <= 0 {
		t.Fatalf("allocate free port = %d, %v", free, ok)
	}
}
