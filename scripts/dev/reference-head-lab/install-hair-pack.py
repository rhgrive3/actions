"""Place this private pack alongside a locally built INKWAVE site."""
import argparse
import hashlib
import html
import json
import re
import shutil
from pathlib import Path

def install(build, pack):
    build, pack = build.resolve(), pack.resolve()
    index = (build / "index.html").read_text(encoding="utf-8")
    match = re.search(r'<base\s+href="\./(_versions/[0-9a-f]+/)"', index)
    prefix = match.group(1) if match else ""
    version = build / prefix
    if not (version / "src/game/octoling-local-model.js").is_file():
        raise ValueError("Use a local INKWAVE build from #2154 or a later compatible commit.")
    out = version / "local-hair"
    shortcut = build / "hair-lab.html"
    if out.exists() or out.is_symlink() or shortcut.exists() or shortcut.is_symlink():
        raise ValueError("A private hair lab is already installed; use a fresh local build.")
    gate = version / "src/game/octoling-local-model.js"
    can_play = "registerLocalReferenceHeadInstaller" in gate.read_text(encoding="utf-8")
    game = build / "hair-game.html"
    startup = 'src="./patches/loading-cache/runtime/startup.mjs"'
    if can_play and (game.exists() or game.is_symlink() or index.count(startup) != 1):
        raise ValueError("Cannot create the optional private gameplay entry safely.")
    inventory = json.loads((pack / "manifest.json").read_text(encoding="utf-8"))
    for name, sha in inventory.items():
        f = (pack / name).resolve()
        if not f.is_relative_to(pack) or not f.is_file() or hashlib.sha256(f.read_bytes()).hexdigest() != sha:
            raise ValueError(f"Pack validation failed: {name}")
    shutil.copytree(pack, out)
    target = f"./{prefix}local-hair/gallery.html"
    escaped = html.escape(target, quote=True)
    shortcut.write_text(f'<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url={escaped}"><a href="{escaped}">INKWAVE Hair Lab</a>\n', encoding="utf-8")
    if can_play:
        game.write_text(index.replace(startup,'src="./local-hair/game-boot.mjs"'),encoding="utf-8")
    return target

if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("build", type=Path, help="Built INKWAVE directory containing index.html")
    try:
        install(p.parse_args().build, Path(__file__).resolve().parent / "local-hair")
    except (ValueError, OSError) as error:
        p.error(str(error))
    print("Serve your local build and open /hair-lab.html")
