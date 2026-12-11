#!/bin/sh
# Research prototype: every runtime x every script, one at a time. Args: <scratch> <repo>
# Expects <scratch>/inputs/{simple_hero,owner_hero}.blender.py, the runtimes under <scratch>/dl and <scratch>/py.
SCR="$1"; R="$2"; H="$R/scripts/research/headless-blender"; PY="$SCR/py/tools/Scripts/python.exe"
MOT="${MOTION_DIR:?set MOTION_DIR to a folder with quaternius-ual1.glb and quaternius-ual2.glb}"
run() { "$PY" "$H/run_pipeline.py" --label "$1" --runner "$2" --exe "$3" --script "$4" --imports "$5" --out "$SCR/runs" >> "$SCR/matrix.jsonl" 2>>"$SCR/matrix.err"; }
for label in inst453 zip4517 zip531 bpy4517 bpy531 zip531again bpy531again; do
  case $label in
    inst453) kind=blender; exe="C:/Program Files/Blender Foundation/Blender 4.5/blender.exe";;
    zip4517) kind=blender; exe="$SCR/dl/b45/blender-4.5.17-windows-x64/blender.exe";;
    zip531|zip531again) kind=blender; exe="$SCR/dl/b53/blender-5.3.1-windows-x64/blender.exe";;
    bpy4517) kind=bpy; exe="$SCR/py/v45/Scripts/python.exe";;
    bpy531|bpy531again) kind=bpy; exe="$SCR/py/v53/Scripts/python.exe";;
  esac
  run $label $kind "$exe" "$R/src/main/blender/examples/crate.blender.py" ""
  run $label $kind "$exe" "$R/src/main/blender/examples/forest.blender.py" ""
  run $label $kind "$exe" "$SCR/inputs/simple_hero.blender.py" ""
  run $label $kind "$exe" "$SCR/inputs/owner_hero.blender.py" # a copy of a real project script "$MOT/quaternius-ual1.glb,$MOT/quaternius-ual2.glb"
  run $label $kind "$exe" "$H/stress.blender.py" ""
done
echo MATRIX-DONE >> "$SCR/matrix.jsonl"
