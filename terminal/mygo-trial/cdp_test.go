// SPDX-License-Identifier: Apache-2.0

package main

import "testing"

func TestNativeCDPConfigWindowsDefault(t *testing.T) {
	args, endpoint := nativeCDPConfig("windows", "")
	if args != "--remote-debugging-port=43155" || endpoint != "http://127.0.0.1:43155" {
		t.Fatalf("default CDP config = %q %q", args, endpoint)
	}
}

func TestNativeCDPConfigPreservesArgumentsAndExplicitPort(t *testing.T) {
	args, endpoint := nativeCDPConfig("windows", "--disable-features=Foo --remote-debugging-port=9222")
	if args != "--disable-features=Foo --remote-debugging-port=9222" {
		t.Fatalf("args = %q", args)
	}
	if endpoint != "http://127.0.0.1:9222" {
		t.Fatalf("endpoint = %q", endpoint)
	}

	args, endpoint = nativeCDPConfig("windows", "--remote-debugging-port 9333")
	if args != "--remote-debugging-port 9333" || endpoint != "http://127.0.0.1:9333" {
		t.Fatalf("space-separated port = %q %q", args, endpoint)
	}

	args, endpoint = nativeCDPConfig("windows", "--disable-features=Foo")
	if args != "--disable-features=Foo --remote-debugging-port=43155" {
		t.Fatalf("appended args = %q", args)
	}
	if endpoint != "http://127.0.0.1:43155" {
		t.Fatalf("endpoint = %q", endpoint)
	}
}

func TestNativeCDPConfigDoesNotAdvertiseEphemeralOrLinuxCDP(t *testing.T) {
	args, endpoint := nativeCDPConfig("windows", "--remote-debugging-port=0")
	if args != "--remote-debugging-port=0" || endpoint != "" {
		t.Fatalf("ephemeral CDP config = %q %q", args, endpoint)
	}
	args, endpoint = nativeCDPConfig("linux", "--remote-debugging-port=9222")
	if args != "--remote-debugging-port=9222" || endpoint != "" {
		t.Fatalf("linux CDP config = %q %q", args, endpoint)
	}
}
