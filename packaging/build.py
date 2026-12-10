"""Builds the standalone app with PyInstaller (no Python needed on the user's machine).

    python -m pip install "pyinstaller>=6,<7"
    python packaging/build.py

Output: dist/RoadmapPlanner/ (folder build). The Windows installer is made from it
by packaging/installer.iss (see .github/workflows/release.yml).
"""
import os
from pathlib import Path

import PyInstaller.__main__

ROOT = Path(__file__).resolve().parents[1]
SEP = os.pathsep  # PyInstaller's --add-data separator (";" on Windows, ":" elsewhere)

PyInstaller.__main__.run([
    str(ROOT / "app.py"),
    "--name=RoadmapPlanner",
    "--noconfirm",
    "--clean",
    "--windowed",                       # no console window
    "--onedir",                         # fast start; the installer ships the folder
    f"--icon={ROOT / 'assets' / 'icon.ico'}",
    f"--add-data={ROOT / 'web'}{SEP}web",
    f"--add-data={ROOT / 'templates'}{SEP}templates",
    f"--distpath={ROOT / 'dist'}",
    f"--workpath={ROOT / 'build'}",
    f"--specpath={ROOT / 'build'}",
])
