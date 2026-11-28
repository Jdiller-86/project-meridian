#!/usr/bin/python3
"""Receive a web build through the dedicated forced-command SSH key."""
import fcntl
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile
import zipfile

site = Path("/srv/project-meridian")
releases = site / "releases"
command = re.fullmatch(r"publish ([0-9a-f]{40}) ([0-9]{1,18})", os.environ.get("SSH_ORIGINAL_COMMAND", ""))
if not command:
    sys.exit("Expected a Meridian build SHA and GitHub run number")
sha, run = command.groups()
name = f"{int(run):018d}-{sha}"
os.umask(0o022)
with (site / ".deploy.lock").open("a") as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    current = site / "current"
    if current.is_symlink() and current.resolve().name > name:
        sys.exit("A newer build is already live")
    with tempfile.TemporaryDirectory(dir=releases) as temp:
        work = Path(temp)
        archive = work / "web.zip"
        with archive.open("wb") as out:
            while chunk := sys.stdin.buffer.read(1024 * 1024):
                out.write(chunk)
                if out.tell() > 1024**3:
                    sys.exit("Web archive exceeds 1 GiB")
        web = work / "web"
        with zipfile.ZipFile(archive) as bundle:
            members = bundle.infolist()
            if sum(x.file_size for x in members) > 2 * 1024**3 or len(members) > 25000:
                sys.exit("Web build exceeds site limits")
            for member in members:
                path = Path(member.filename)
                if path.is_absolute() or ".." in path.parts or "\\" in member.filename:
                    sys.exit("Unexpected archive path")
                if not member.is_dir():
                    target = web / path
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with bundle.open(member) as source, target.open("xb") as out:
                        shutil.copyfileobj(source, out)
        if not all((web / f).is_file() for f in ["index.html", "sw.js", "assets/music/empires-beyond-the-horizon.mp3"]):
            sys.exit("Incomplete Meridian build")
        (web / "build.txt").write_text(sha + "\n")
        if not (releases / name).exists():
            web.rename(releases / name)
        link = work / "new-current"
        link.symlink_to(releases / name)
        link.replace(current)
    versions = sorted(p for p in releases.iterdir() if re.fullmatch(r"[0-9]{18}-[0-9a-f]{40}", p.name))
    for old in versions[:-2]:
        shutil.rmtree(old)
    print("Published " + sha)
