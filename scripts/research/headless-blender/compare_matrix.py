"""Research prototype: compares every exported .glb and preview .png between pairs of runs
made by matrix.sh (folders <runs>/<script>--<label>/). Prints one table row per pair.

  python compare_matrix.py <runs folder> [labelA:labelB ...]
"""
import glob
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from compare_glb import compare, compare_png  # noqa: E402

RUNS = sys.argv[1]
PAIRS = [p.split(":") for p in sys.argv[2:]] or [
    ["zip531", "zip531again"], ["bpy531", "bpy531again"],
    ["zip4517", "bpy4517"], ["zip531", "bpy531"],
    ["inst453", "zip4517"], ["inst453", "zip531"],
]
SCRIPTS = ["crate", "forest", "simple_hero", "owner_hero", "stress"]
RANK = ["bytes", "content", "numeric", "structure", "different", "missing"]

for a, b in PAIRS:
    for s in SCRIPTS:
        ra, rb = os.path.join(RUNS, f"{s}--{a}"), os.path.join(RUNS, f"{s}--{b}")
        glbs = sorted(os.path.relpath(p, ra) for p in glob.glob(os.path.join(ra, "project", "**", "*.glb"), recursive=True))
        worst, notes = "bytes", []
        for g in glbs:
            pb = os.path.join(rb, g)
            if not os.path.exists(pb):
                level = "missing"
            else:
                r = compare(os.path.join(ra, g), pb)
                level = r["level"]
                if level in ("numeric", "structure"):
                    notes.append(f"{os.path.basename(g)}: max diff {r['max_accessor_diff']:.2g}{'' if r['images_same'] else ', textures differ'}")
                if level == "different":
                    notes.append(f"{os.path.basename(g)}: {json.dumps(r['diffs'])[:300]}")
            if RANK.index(level) > RANK.index(worst):
                worst = level
        pngs = sorted(os.path.basename(p) for p in glob.glob(os.path.join(ra, "run", "previews", "*.png")))
        same = 0
        worst_px = 0.0
        for p in pngs:
            pb = os.path.join(rb, "run", "previews", p)
            if os.path.exists(pb):
                r = compare_png(os.path.join(ra, "run", "previews", p), pb)
                same += 1 if r.get("identical") else 0
                worst_px = max(worst_px, r.get("pixels_over_16", 100.0))
        print(json.dumps({"pair": f"{a} vs {b}", "script": s, "glbs": len(glbs), "glb_level": worst,
                          "previews_identical": f"{same}/{len(pngs)}", "worst_preview_pixels_over_16_pct": worst_px, "notes": notes[:4]}))
