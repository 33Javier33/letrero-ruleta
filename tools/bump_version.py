#!/usr/bin/env python3
"""Sube la versión (sw.js + version.json) y recalcula las huellas SHA-256.

Uso:
  python3 tools/bump_version.py          # sube +1 y recalcula
  python3 tools/bump_version.py --check  # solo verifica que las huellas estén al día (CI)
"""
import hashlib
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
FILES = [
    "index.html",
    "index2.html",
    "letrero.html",
    "letrero2.html",
    "sw.js",
    "manifest.json",
    "operador/index.html",
    "operador/sw.js",
    "operador/manifest.json",
    "navidad-bg.jpg",
    "navidad-logo.png",
    "anonuevo-bg.jpg",
    "anonuevo-logo.png",
    "lim-navidad.jpg",
    "lim-anonuevo.jpg",
]


def sha256(rel):
    return hashlib.sha256((ROOT / rel).read_bytes()).hexdigest()


def manifest(version):
    return {
        "version": str(version),
        "files": FILES,
        "sha256": {f: sha256(f) for f in FILES},
    }


def write_manifest(data):
    (ROOT / "version.json").write_text(json.dumps(data, indent=2) + "\n")


def main():
    sw = ROOT / "sw.js"
    src = sw.read_text()
    m = re.search(r"pantalla-ruleta-v(\d+)", src)
    current = int(m.group(1))

    if "--check" in sys.argv:
        on_disk = json.loads((ROOT / "version.json").read_text())
        expected = manifest(current)
        if on_disk != expected:
            print("version.json desactualizado: ejecuta python3 tools/bump_version.py")
            sys.exit(1)
        print("version.json OK (v%d, %d archivos verificados)" % (current, len(FILES)))
        return

    new = current + 1
    sw.write_text(src.replace("pantalla-ruleta-v%d" % current, "pantalla-ruleta-v%d" % new, 1))
    write_manifest(manifest(new))
    print("v%d -> v%d" % (current, new))


if __name__ == "__main__":
    main()
