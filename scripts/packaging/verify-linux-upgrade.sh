#!/usr/bin/env bash
# Prove the Linux package upgrade path against real release packages.
#
# The current linxira-zeta package is the dependency-only suite meta package:
# it carries no payload, pins the component packages with versioned depends, and
# replaces/conflicts the retired names (including linxira-zetawork).
#
# Two transactions are exercised, each in its own pacman root (the host system
# is never touched):
#
#   1. linxira-zeta <old> -> linxira-zeta <new>   (same package name). The old
#      zetawork-era desktop payload is removed by the upgrade; the new suite
#      package installs no files. Asserts the installed version, that the old
#      zetawork file set is gone, the suite meta contract, and that ~/.zeta is
#      byte-identical.
#   2. linxira-zetawork (synthetic stub, the retired package name) -> the real
#      new package through a file:// sync repository, so pacman applies the
#      published Replaces/Conflicts rather than a bare -U.
#
# --component is optional. Each supplied package must be pinned by the suite
# package's depends, must provide the matching virtual (zetacode/zetaide), and
# must carry a non-empty /usr/bin payload. Components are not installed in the
# meta transaction: the meta package has no files and no dependency closure.
#
# Requires: pacman, bsdtar (libarchive), sha256sum, root. Intended for an Arch
# container (archlinux:base) and for a Linxira WSL/root environment.

set -euo pipefail
export LC_ALL=C

OLD_PKG=""
NEW_PKG=""
EXPECT_OLD=""
EXPECT_NEW=""
WORKDIR=""
COMPONENT_PKGS=()

usage() {
	cat <<'EOF'
Usage:
  verify-linux-upgrade.sh --old <linxira-zeta-old.pkg.tar.zst> \
                          --new <linxira-zeta-new.pkg.tar.zst> \
                          [--component <component.pkg.tar.zst> ...] \
                          [--expect-old X] [--expect-new Y] [--workdir DIR]

Proves:
  - the old linxira-zeta package upgrades in place to the new suite package;
  - the new suite package is dependency-only (no payload), depends on
    linxira-zeta-c-bin and linxira-zeta-ide, and replaces/conflicts
    linxira-zetawork;
  - the old zetawork file set is removed and ~/.zeta stays byte-identical;
  - a retired linxira-zetawork package is replaced through pacman -Su.

--component packages are optional; when supplied, their provides and non-empty
/usr/bin payloads are verified. They are not installed in the meta transaction.
EOF
	exit "${1:-2}"
}

while [[ $# -gt 0 ]]; do
	case "$1" in
	--old)
		OLD_PKG=${2:?--old needs a package}
		shift 2
		;;
	--new)
		NEW_PKG=${2:?--new needs a package}
		shift 2
		;;
	--component)
		COMPONENT_PKGS+=("${2:?--component needs a package}")
		shift 2
		;;
	--expect-old)
		EXPECT_OLD=${2:?}
		shift 2
		;;
	--expect-new)
		EXPECT_NEW=${2:?}
		shift 2
		;;
	--workdir)
		WORKDIR=${2:?}
		shift 2
		;;
	-h | --help) usage 0 ;;
	*) echo "unknown argument: $1" >&2; usage ;;
	esac
done

[[ -n $OLD_PKG && -n $NEW_PKG ]] || usage
[[ -f $OLD_PKG ]] || {
	echo "missing old package: $OLD_PKG" >&2
	exit 2
}
[[ -f $NEW_PKG ]] || {
	echo "missing new package: $NEW_PKG" >&2
	exit 2
}
for component_pkg in "${COMPONENT_PKGS[@]}"; do
	[[ -f $component_pkg ]] || {
		echo "missing component package: $component_pkg" >&2
		exit 2
	}
done
if [[ $(id -u) -ne 0 ]]; then
	echo "this test installs packages into a disposable root and needs root" >&2
	exit 2
fi
for tool in pacman bsdtar sha256sum; do
	command -v "$tool" >/dev/null || {
		echo "missing required tool: $tool" >&2
		exit 2
	}
done

WORKDIR=${WORKDIR:-$(mktemp -d "${TMPDIR:-/tmp}/zeta-upgrade.XXXXXX")}
mkdir -p "$WORKDIR"
OLD_PKG=$(cd "$(dirname "$OLD_PKG")" && pwd)/$(basename "$OLD_PKG")
NEW_PKG=$(cd "$(dirname "$NEW_PKG")" && pwd)/$(basename "$NEW_PKG")
COMPONENTS=()
for component_pkg in "${COMPONENT_PKGS[@]}"; do
	COMPONENTS+=("$(cd "$(dirname "$component_pkg")" && pwd)/$(basename "$component_pkg")")
done
# Never read the host's repository configuration: these roots have no sync DBs.
MIN_CONF="$WORKDIR/pacman-min.conf"
cat >"$MIN_CONF" <<'EOF'
[options]
Architecture = auto
SigLevel = Never
EOF

FAILS=0
pass() { printf 'PASS: %s\n' "$*"; }
fail() {
	printf 'FAIL: %s\n' "$*" >&2
	FAILS=$((FAILS + 1))
}
pkg_version() {
	pacman --root "$1" --dbpath "$1/var/lib/pacman" -Q "$2" 2>/dev/null | awk '{print $2}' || true
}
pkg_files() {
	pacman --root "$1" --dbpath "$1/var/lib/pacman" -Ql "$2" 2>/dev/null | awk 'NF > 1 {print $2}' || true
}
init_root() {
	local root=$1
	mkdir -p "$root/var/lib/pacman/local" "$root/var/cache/pacman/pkg" "$root/etc"
}
# -dd: these roots have no dependency closure; the package transaction
# semantics (replace, file ownership, upgrade) are what this test proves.
pacman_into() {
	local root=$1
	shift
	pacman --root "$root" --dbpath "$root/var/lib/pacman" --config "$MIN_CONF" \
		--cachedir "$root/var/cache/pacman/pkg" --noconfirm -dd -U "$@"
}

echo "== metadata =="
OLD_PKGINFO=$(bsdtar -xOf "$OLD_PKG" .PKGINFO)
NEW_PKGINFO=$(bsdtar -xOf "$NEW_PKG" .PKGINFO)
OLD_VERSION=$(sed -n 's/^pkgver = //p' <<<"$OLD_PKGINFO")
NEW_VERSION=$(sed -n 's/^pkgver = //p' <<<"$NEW_PKGINFO")
pass "old package $OLD_VERSION, new package $NEW_VERSION"
if [[ -n $EXPECT_OLD && $OLD_VERSION != "$EXPECT_OLD" ]]; then
	fail "old package version $OLD_VERSION != $EXPECT_OLD"
fi
if [[ -n $EXPECT_NEW && $NEW_VERSION != "$EXPECT_NEW" ]]; then
	fail "new package version $NEW_VERSION != $EXPECT_NEW"
fi
if grep -qx 'replaces = linxira-zetawork' <<<"$NEW_PKGINFO" &&
	grep -Eqx 'conflicts? = linxira-zetawork' <<<"$NEW_PKGINFO"; then
	pass "suite package replaces and conflicts linxira-zetawork"
else
	fail "suite package does not declare Replaces/Conflicts linxira-zetawork"
fi
for component_name in linxira-zeta-c-bin linxira-zeta-ide; do
	if grep -Eqx "depend = ${component_name}([<>=].*)?" <<<"$NEW_PKGINFO"; then
		pass "suite package depends on $component_name"
	else
		fail "suite package does not declare depend on $component_name"
	fi
done
NEW_FILE_LIST=$(bsdtar -tf "$NEW_PKG")
if grep -qv '^\.' <<<"$NEW_FILE_LIST"; then
	fail "suite package carries installable files: $(grep -v '^\.' <<<"$NEW_FILE_LIST" | tr '\n' ' ')"
else
	pass "suite package carries no installable payload (metadata only)"
fi
if grep -qx 'size = 0' <<<"$NEW_PKGINFO"; then
	pass "suite package installed size is 0"
else
	fail "suite package does not declare size = 0"
fi
[[ -n $EXPECT_NEW ]] || EXPECT_NEW=$NEW_VERSION

echo "== component packages =="
if [[ ${#COMPONENTS[@]} -eq 0 ]]; then
	echo "note: no --component packages supplied; component payloads not inspected"
else
	for component_pkg in "${COMPONENTS[@]}"; do
		COMPONENT_INFO=$(bsdtar -xOf "$component_pkg" .PKGINFO)
		COMPONENT_NAME=$(sed -n 's/^pkgname = //p' <<<"$COMPONENT_INFO")
		COMPONENT_VERSION=$(sed -n 's/^pkgver = //p' <<<"$COMPONENT_INFO")
		case $COMPONENT_NAME in
		linxira-zeta-c-bin)
			COMPONENT_PROVIDES=zetacode
			COMPONENT_PAYLOAD=usr/bin/zetacode
			;;
		linxira-zeta-ide)
			COMPONENT_PROVIDES=zetaide
			COMPONENT_PAYLOAD=usr/bin/zetaide
			;;
		*)
			fail "unexpected component package '$COMPONENT_NAME'"
			continue
			;;
		esac
		if grep -Eqx "depend = ${COMPONENT_NAME}([<>=].*)?" <<<"$NEW_PKGINFO"; then
			pass "suite package pins $COMPONENT_NAME $COMPONENT_VERSION"
		else
			fail "component $COMPONENT_NAME is not pinned by the suite package"
		fi
		if grep -qx "provides = $COMPONENT_PROVIDES" <<<"$COMPONENT_INFO"; then
			pass "$COMPONENT_NAME provides $COMPONENT_PROVIDES"
		else
			fail "$COMPONENT_NAME does not provide $COMPONENT_PROVIDES"
		fi
		COMPONENT_LISTING=$(bsdtar -tvf "$component_pkg")
		COMPONENT_SIZE=$(awk -v path="$COMPONENT_PAYLOAD" '$NF == path {print $5; exit}' <<<"$COMPONENT_LISTING")
		if [[ $COMPONENT_SIZE =~ ^[0-9]+$ && $COMPONENT_SIZE -gt 0 ]]; then
			pass "$COMPONENT_NAME carries /$COMPONENT_PAYLOAD ($COMPONENT_SIZE bytes)"
		else
			fail "$COMPONENT_NAME is missing a non-empty /$COMPONENT_PAYLOAD"
		fi
	done
fi

echo "== transaction 1: same package name (retired desktop -> dependency-only suite) =="
ROOT_A="$WORKDIR/root-a"
HOME_A="$WORKDIR/home-a"
init_root "$ROOT_A"
mkdir -p "$HOME_A/.zeta/agent/sessions/encoded-cwd"
printf '{"model":"keep-me"}\n' >"$HOME_A/.zeta/config.json"
printf '{"port":43141}\n' >"$HOME_A/.zeta/serve.json"
printf '{"projects":["/work/keep"]}\n' >"$HOME_A/.zeta/projects.json"
printf '{"turns":1}\n' >"$HOME_A/.zeta/agent/sessions/encoded-cwd/session.json"
CONFIG_SUM=$(cd "$HOME_A" && find .zeta -type f -print0 | sort -z | xargs -0 -r sha256sum)

pacman_into "$ROOT_A" "$OLD_PKG" >/dev/null
INSTALLED_OLD=$(pkg_version "$ROOT_A" linxira-zeta)
[[ $INSTALLED_OLD == "$OLD_VERSION" ]] && pass "old package installed ($INSTALLED_OLD)" || fail "old install version $INSTALLED_OLD != $OLD_VERSION"

pacman_into "$ROOT_A" "$NEW_PKG" >/dev/null
INSTALLED_NEW=$(pkg_version "$ROOT_A" linxira-zeta)
[[ $INSTALLED_NEW == "$EXPECT_NEW" ]] && pass "upgraded version is $INSTALLED_NEW" || fail "upgraded version $INSTALLED_NEW != $EXPECT_NEW"

for stale in usr/bin/zetawork usr/lib/zetawork; do
	[[ ! -e "$ROOT_A/$stale" ]] && pass "old path removed: /$stale" || fail "old path survived the upgrade: /$stale"
done
INSTALLED_FILES=$(pkg_files "$ROOT_A" linxira-zeta)
[[ -z $INSTALLED_FILES ]] && pass "installed suite package owns no files" || fail "installed suite package owns files: $(tr '\n' ' ' <<<"$INSTALLED_FILES")"

CONFIG_SUM_AFTER=$(cd "$HOME_A" && find .zeta -type f -print0 | sort -z | xargs -0 -r sha256sum)
[[ $CONFIG_SUM == "$CONFIG_SUM_AFTER" ]] && pass "~/.zeta is byte-identical" || fail "~/.zeta changed during the upgrade"

echo "== transaction 2: retired linxira-zetawork is replaced =="
ROOT_B="$WORKDIR/root-b"
REPO_B="$WORKDIR/repo-b"
init_root "$ROOT_B"
mkdir -p "$REPO_B"
STUB="$WORKDIR/linxira-zetawork-1.4.1-1-any.pkg.tar.zst"
STUB_DIR=$(mktemp -d "$WORKDIR/stub.XXXXXX")
mkdir -p "$STUB_DIR/usr/bin"
printf '#!/bin/sh\necho zetawork\n' >"$STUB_DIR/usr/bin/zetawork"
chmod 755 "$STUB_DIR/usr/bin/zetawork"
cat >"$STUB_DIR/.PKGINFO" <<'EOF'
pkgname = linxira-zetawork
pkgbase = linxira-zetawork
pkgver = 1.4.1-1
pkgdesc = synthetic retired zetawork package (test fixture for Replaces)
url = https://github.com/Linxira-OS/linxira-zeta
builddate = 0
packager = verify-linux-upgrade
size = 32
arch = any
license = MIT
provides = zetawork
EOF
bsdtar --zstd -cf "$STUB" -C "$STUB_DIR" .PKGINFO -C "$STUB_DIR" usr
pacman_into "$ROOT_B" "$STUB" >/dev/null
[[ $(pkg_version "$ROOT_B" linxira-zetawork) == 1.4.1-1 ]] && pass "synthetic linxira-zetawork installed" || fail "synthetic linxira-zetawork was not installed"

cp "$NEW_PKG" "$REPO_B/"
(cd "$REPO_B" && repo-add -q linxira-zeta.db.tar.zst "$(basename "$NEW_PKG")" >/dev/null)
cat >"$WORKDIR/pacman-test.conf" <<EOF
[options]
Architecture = auto
SigLevel = Never
[linxira-zeta]
Server = file://$REPO_B
EOF
pacman --root "$ROOT_B" --dbpath "$ROOT_B/var/lib/pacman" \
	--cachedir "$ROOT_B/var/cache/pacman/pkg" --config "$WORKDIR/pacman-test.conf" \
	--noconfirm -Sy >/dev/null
pacman --root "$ROOT_B" --dbpath "$ROOT_B/var/lib/pacman" \
	--cachedir "$ROOT_B/var/cache/pacman/pkg" --config "$WORKDIR/pacman-test.conf" \
	--noconfirm -dd -Su >/dev/null
if pacman --root "$ROOT_B" --dbpath "$ROOT_B/var/lib/pacman" -Q linxira-zetawork >/dev/null 2>&1; then
	fail "linxira-zetawork survived pacman -Su"
else
	pass "linxira-zetawork was replaced by linxira-zeta"
fi
[[ $(pkg_version "$ROOT_B" linxira-zeta) == "$EXPECT_NEW" ]] && pass "replacement installed at $EXPECT_NEW" || fail "replacement version is $(pkg_version "$ROOT_B" linxira-zeta)"
[[ ! -e "$ROOT_B/usr/bin/zetawork" ]] && pass "stub file /usr/bin/zetawork removed" || fail "stub file /usr/bin/zetawork survived"

echo
if [[ $FAILS -ne 0 ]]; then
	echo "Linux upgrade verification FAILED ($FAILS problem(s)); roots kept in $WORKDIR" >&2
	exit 1
fi
echo "Linux upgrade verification passed: $OLD_VERSION -> $EXPECT_NEW in place, suite meta contract intact, linxira-zetawork replaced, ~/.zeta preserved."
rm -rf "$WORKDIR"
