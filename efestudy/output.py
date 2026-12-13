"""Static pack boundaries, public input approval and reproducible inventory."""

import hashlib
import json
import re
import shutil
import stat
import tempfile
from contextlib import contextmanager
from pathlib import Path, PureWindowsPath

ROOT = Path(__file__).resolve().parents[1]
DEMO = ROOT / "examples/fluids-101"
TEMPLATES = ROOT / "templates"
PUBLIC = "public-demo"
PRIVATE = "private"
MANIFEST = "manifest.json"
IMAGES = {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"}
STATIC = {".css", ".js", ".woff", ".woff2", ".ttf"}
DEVICE = re.compile(r"(?i)(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)")
PRIVATE_MARKER = re.compile(
    rb"""(?i)file:///|[a-z]:[\\/]+users[\\/]+|/(?:users|home)/|<metadata\b|<meta\s+name=["']author["']"""
)


def _mode(path):
    info = path.lstat()
    if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
        raise ValueError(f"Linked path is forbidden: {path.name}")
    if stat.S_ISREG(info.st_mode) and info.st_nlink > 1:
        raise ValueError(f"Hard-linked file is forbidden: {path.name}")
    return info.st_mode


def checked_path(path):
    """Reject links before following any intermediate directory, even on Windows."""
    path = Path(path).absolute()
    if ".." in path.parts:
        raise ValueError("Parent traversal in build path")
    for part in (*reversed(path.parents), path):
        try:
            _mode(part)
        except FileNotFoundError:
            break
    return path.resolve()


def safe_name(name):
    win = PureWindowsPath(name)
    if (win.anchor or "\\" in name or ":" in name or
            any(not p or p.startswith(".") or p.endswith((" ", ".")) or DEVICE.match(p)
                for p in name.split("/"))):
        raise ValueError(f"Unsafe relative path: {name!r}")


def source(root, name, suffixes=(".md",)):
    safe_name(name)
    path = checked_path(root / name)
    if not path.is_relative_to(root) or path.suffix.lower() not in suffixes:
        raise ValueError(f"Unexpected course source: {name}")
    if path.exists() and not path.is_file():
        raise ValueError(f"Expected regular file: {name}")
    return path


def inventory(root):
    """Inspect before descending. Never glob through a junction."""
    files = {}

    def walk(folder):
        for item in sorted(folder.iterdir()):
            safe_name(item.name)
            mode = _mode(item)
            if not item.resolve().is_relative_to(root):
                raise ValueError(f"Path outside root: {item.name}")
            if stat.S_ISDIR(mode):
                walk(item)
            elif stat.S_ISREG(mode):
                files[item.relative_to(root).as_posix()] = item
            else:
                raise ValueError(f"Unexpected file type: {item.name}")

    root = checked_path(root)
    if root.exists():
        walk(root)
    return files


def check_asset(name, figures):
    ext = Path(name).suffix.lower()
    if figures:
        if ext in {".html", ".htm", ".xhtml"}:
            raise ValueError(f"HTML is not a figure: {name}")
        if ext not in IMAGES:
            raise ValueError(f"Unexpected figure: {name}")
    elif (name.casefold().startswith("img/") or name.casefold() == "search-index.js" or
          (ext not in STATIC and not re.fullmatch(r"(?:.*[-.])?(?:LICENSE|LEGAL)(?:\.txt)?", Path(name).name))):
        raise ValueError(f"Unexpected template asset: {name}")


def destination(root, name):
    safe_name(name)
    target = checked_path(root / name)
    if not target.is_relative_to(root) or target.exists():
        raise ValueError(f"Unsafe or duplicate destination: {name}")
    return target


def copy_assets(root, dest, *, figures=False):
    files = inventory(root)
    for name, item in files.items():
        check_asset(name, figures)
        target = destination(dest, name)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(item, target)
    return list(files)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def approved_digest(path):
    # Git checkouts may use CRLF. Output manifests always hash the actual bytes.
    if path.suffix.lower() in {".ttf", ".woff", ".woff2"}:
        return digest(path)
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def public_inputs():
    policy = checked_path(Path(__file__).with_name("public-demo.sha256"))
    entries = policy.read_text(encoding="utf-8").splitlines()
    return {name: checksum for checksum, name in (line.split("  ", 1) for line in entries)}


def check_demo(templates):
    if templates != TEMPLATES:
        raise ValueError("Public demo requires bundled templates")
    approved = public_inputs()
    for folder in (templates / "assets", DEMO / "figures"):
        for path in inventory(folder).values():
            if path.relative_to(ROOT).as_posix() not in approved:
                raise ValueError(f"Unexpected public asset: {path.name}")
    for name, expected in approved.items():
        safe_name(name)
        path = checked_path(ROOT / name)
        if not path.is_file() or approved_digest(path) != expected:
            raise ValueError(f"Unapproved public input or private metadata: {name}")


def manifest(files, audience):
    if audience not in (PUBLIC, PRIVATE):
        raise ValueError("Unknown output audience")
    if not {"index.html", "assets/search-index.js"} <= files.keys():
        raise ValueError("Incomplete pack: missing index or search data")
    for name in files:
        if name.startswith("assets/img/"):
            check_asset(name.removeprefix("assets/img/"), True)
        elif name.startswith("assets/") and name != "assets/search-index.js":
            check_asset(name.removeprefix("assets/"), False)
        elif name != "assets/search-index.js" and ("/" in name or not name.endswith(".html")):
            raise ValueError(f"Unexpected output: {name}")
    hashes = {name: digest(path) for name, path in files.items()}
    if audience == PUBLIC:
        allowed = {"index.html", "assets/search-index.js"}
        for name, checksum in public_inputs().items():
            if name.startswith("templates/"):
                asset = name.removeprefix("templates/")
            elif "/figures/" in name:
                asset = "assets/img/" + Path(name).name
            elif name.endswith(".md"):
                allowed.add(Path(name).stem + ".html")
                continue
            else:
                continue
            allowed.add(asset)
            if asset not in files or approved_digest(files[asset]) != checksum:
                raise ValueError(f"Unapproved public asset: {asset}")
        if allowed != files.keys():
            raise ValueError(f"Unexpected or missing public files: {sorted(allowed ^ files.keys())}")
        for name, path in files.items():
            if name.endswith((".html", ".svg", ".js", ".css")) and PRIVATE_MARKER.search(path.read_bytes()):
                raise ValueError(f"Possible private metadata in {name}")
    return {"audience": audience, "sha256": hashes}


def seal(root, audience, expected):
    files = inventory(root)
    if len(set(name.casefold() for name in expected)) != len(expected):
        raise ValueError("Duplicate output filename")
    if files.keys() != set(expected):
        raise ValueError(f"Unexpected or missing output: {sorted(files.keys() ^ set(expected))}")
    data = manifest(files, audience)
    destination(root, MANIFEST).write_text(
        json.dumps(data, sort_keys=True, indent=2) + "\n", encoding="utf-8", newline="\n"
    )


def verify(files, audience=None):
    if MANIFEST not in files:
        raise ValueError("Missing manifest.json. Use a fresh output directory for legacy builds.")
    saved = json.loads(files[MANIFEST].read_text(encoding="utf-8"))
    if not isinstance(saved, dict) or (audience and saved.get("audience") != audience):
        raise ValueError("Invalid manifest or incompatible output audience")
    payload = {name: path for name, path in files.items() if name != MANIFEST}
    recorded = saved.get("sha256")
    if not isinstance(recorded, dict) or recorded.keys() != payload.keys():
        raise ValueError("Unexpected or missing files. Preserve stale output and use a fresh directory.")
    if saved != manifest(payload, saved.get("audience")):
        raise ValueError("Stale, unexpected or modified output. Preserve it and build to a fresh directory.")


@contextmanager
def stage(out, audience):
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out.parent, prefix=".efestudy-") as tmp:
        fresh = Path(tmp) / "pack"
        fresh.mkdir()
        yield fresh
        verify(inventory(fresh), audience)
        checked_path(out)
        if not out.exists():
            fresh.rename(out)
            return
        if any(out.iterdir()):
            verify(inventory(out), audience)
        # A failed rollback must survive automatic staging cleanup.
        backup = Path(tmp).with_suffix(".previous")
        if backup.exists():
            raise ValueError("Backup destination already exists")
        out.rename(backup)
        try:
            fresh.rename(out)
        except BaseException:
            backup.rename(out)
            raise
        shutil.rmtree(backup)
