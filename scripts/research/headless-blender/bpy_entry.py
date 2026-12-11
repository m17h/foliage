# Research prototype (not wired into the app): runs Foliage's real bootstrap.py inside
# the `bpy` Python module (Blender as a Python module, PyPI "bpy") instead of the
# blender executable, so the same scripts, guard rails, exports and previews can be compared.
#
#   <python with bpy> -I bpy_entry.py -- <run.json>
#
# Emulates the command line Foliage gives blender.exe (src/main/blender/command.ts):
#   --background        the module never has a window
#   --factory-startup   read_factory_settings() below (BLENDER_USER_* already point at an empty profile)
#   --offline-mode      online access is off in factory settings
#   --disable-autoexec  off in factory settings
#   --python-exit-code 3  an uncaught error exits with 3
import os
import runpy
import sys
import traceback

cfg = sys.argv[sys.argv.index("--") + 1]
import bpy  # noqa: E402  (loads Blender into this process)

bpy.ops.wm.read_factory_settings(use_empty=False)
bootstrap = os.path.join(os.path.dirname(os.path.abspath(cfg)), "lib", "bootstrap.py")
sys.argv = [bootstrap, "--", cfg]
code = 0
try:
    runpy.run_path(bootstrap, run_name="__main__")
except SystemExit as exc:
    code = exc.code if isinstance(exc.code, int) else 0
except BaseException:  # noqa: BLE001
    traceback.print_exc()
    code = 3
sys.stdout.flush()
sys.stderr.flush()
# A normal exit: os._exit() here made the bpy 4.5 module crash on the way out (0xC0000005).
sys.exit(code)
