Name: project-meridian
Version: %{release_version}
Release: 1
Summary: Project Meridian offline strategy game
License: LicenseRef-Proprietary
Requires: (chromium or google-chrome-stable or microsoft-edge-stable)
Source0: project-meridian
Source1: project-meridian.desktop
Source2: meridian-512.png
AutoReqProv: no
%global debug_package %{nil}
%global __strip /bin/true

%description
A four-era isometric strategy campaign with all game assets included.
Launch Project Meridian from the Games menu to play in a fullscreen game window.

%install
install -Dm755 %{SOURCE0} %{buildroot}%{_bindir}/project-meridian
install -Dm644 %{SOURCE1} %{buildroot}%{_datadir}/applications/project-meridian.desktop
install -Dm644 %{SOURCE2} %{buildroot}%{_datadir}/icons/hicolor/512x512/apps/project-meridian.png

%files
%{_bindir}/project-meridian
%{_datadir}/applications/project-meridian.desktop
%{_datadir}/icons/hicolor/512x512/apps/project-meridian.png
