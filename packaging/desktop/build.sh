#!/usr/bin/env bash
# Run after pnpm build, on a machine with Go and rpmbuild.
set -euo pipefail
version=${1:?Usage: build.sh VERSION OUTPUT_DIRECTORY}
output=${2:?Missing output directory}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
mkdir -p "$output"
output=$(cd "$output" && pwd)
cd "$(dirname "$0")"
web=../../apps/web
test -s "$web/dist/index.html"
# Stage only production files. go:embed bakes them into each executable.
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
cp *.go go.mod "$stage/"
cp -R "$web/dist" "$stage/dist"
go_license="$(go env GOROOT)/LICENSE"
[[ -f "$go_license" ]] || go_license=/usr/share/licenses/golang/LICENSE
cp "$go_license" "$stage/dist/GO-LICENSE.txt"
pushd "$stage" >/dev/null
for arch in amd64 arm64; do
  case "$arch" in
    amd64) label=x64; rpmarch=x86_64 ;;
    arm64) label=arm64; rpmarch=aarch64 ;;
  esac
  opts=(-trimpath -buildvcs=false -ldflags "-s -w -X main.version=$version")
  CGO_ENABLED=0 GOARCH=$arch GOOS=windows go build -trimpath -buildvcs=false -ldflags "-s -w -H windowsgui -X main.version=$version" -o "$output/Project-Meridian-$version-Windows-$label.exe" .
  CGO_ENABLED=0 GOARCH=$arch GOOS=linux go build "${opts[@]}" -o project-meridian .
  tar -czf "$output/Project-Meridian-$version-Linux-$label.tar.gz" project-meridian
  cp "$OLDPWD/project-meridian.desktop" "$OLDPWD/$web/public/icons/meridian-512.png" .
  rpmbuild -bb --target "$rpmarch" --define "_topdir $stage/rpm" \
    --define "_sourcedir $stage" --define "release_version $version" "$OLDPWD/project-meridian.spec"
  cp "$stage/rpm/RPMS/$rpmarch/"*.rpm "$output/"
done
popd >/dev/null
