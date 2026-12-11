# Research prototype: brings a model made elsewhere (imported before this script runs) through
# Foliage's own export checks and preview sheets, so it can be judged like Claude's Blender models.
print("imported:", sorted((o.type, o.name) for o in bpy.data.objects))
print("actions:", [a.name for a in bpy.data.actions])
foliage.export_glb()
