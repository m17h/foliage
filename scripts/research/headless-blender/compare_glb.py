"""Research prototype: how close are two .glb files?

  python compare_glb.py a.glb b.glb            -> one JSON line
  python compare_glb.py --png a.png b.png      -> preview image difference

Levels, best first:
  bytes      byte-identical files
  content    identical apart from asset.generator (the exporter's version string)
  numeric    same structure; every accessor within 1e-5 (float noise)
  structure  same nodes, meshes, skins, joints, clips (names and counts); numbers differ more
  different  structure differs (details listed)
Needs numpy (and Pillow for --png).
"""
import hashlib
import json
import struct
import sys

import numpy as np

COMP = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT2": 4, "MAT3": 9, "MAT4": 16}


def read_glb(path):
    data = open(path, "rb").read()
    magic, _version, _length = struct.unpack_from("<4sII", data, 0)
    assert magic == b"glTF", f"{path} is not a .glb"
    off, doc, binary = 12, None, b""
    while off < len(data):
        n, kind = struct.unpack_from("<II", data, off)
        chunk = data[off + 8: off + 8 + n]
        if kind == 0x4E4F534A:
            doc = json.loads(chunk)
        elif kind == 0x004E4942:
            binary = chunk
        off += 8 + n
    return data, doc, binary


def accessor(doc, binary, i):
    acc = doc["accessors"][i]
    if "bufferView" not in acc:
        return np.zeros((acc["count"], WIDTH[acc["type"]]))
    view = doc["bufferViews"][acc["bufferView"]]
    dt = np.dtype(COMP[acc["componentType"]])
    w = WIDTH[acc["type"]]
    start = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    stride = view.get("byteStride", 0) or dt.itemsize * w
    out = np.empty((acc["count"], w), dtype=np.float64)
    for r in range(acc["count"]):
        out[r] = np.frombuffer(binary, dtype=dt, count=w, offset=start + r * stride)
    return out


def summary(doc):
    anims = sorted((a.get("name"), len(a["channels"])) for a in doc.get("animations", []))
    return {
        "nodes": sorted(n.get("name", "") for n in doc.get("nodes", [])),
        "meshes": sorted((m.get("name"), len(m["primitives"])) for m in doc.get("meshes", [])),
        "materials": sorted(m.get("name", "") for m in doc.get("materials", [])),
        "images": len(doc.get("images", [])),
        "skins": [len(s["joints"]) for s in doc.get("skins", [])],
        "animations": anims,
        "accessors": len(doc.get("accessors", [])),
    }


def compare(a, b):
    da, ja, ba = read_glb(a)
    db, jb, bb = read_glb(b)
    out = {"a": a, "b": b, "bytes_a": len(da), "bytes_b": len(db), "generator_a": ja["asset"].get("generator"), "generator_b": jb["asset"].get("generator")}
    if da == db:
        out["level"] = "bytes"
        return out
    ja2, jb2 = json.loads(json.dumps(ja)), json.loads(json.dumps(jb))
    ja2["asset"].pop("generator", None)
    jb2["asset"].pop("generator", None)
    if ja2 == jb2 and ba == bb:
        out["level"] = "content"
        return out
    sa, sb = summary(ja), summary(jb)
    diffs = {k: [sa[k], sb[k]] for k in sa if sa[k] != sb[k]}
    if diffs or len(ja.get("accessors", [])) != len(jb.get("accessors", [])):
        out["level"] = "different"
        out["diffs"] = {k: (v if len(json.dumps(v)) < 600 else "(long)") for k, v in diffs.items()}
        return out
    # Index buffers: the same triangles in another order (Blender's glTF exporter does not keep
    # triangle order stable for skinned / morphed meshes) count as equal.
    index_of = {}
    for m in ja.get("meshes", []):
        for p in m["primitives"]:
            if "indices" in p:
                index_of[p["indices"]] = p["attributes"]["POSITION"]

    def triangles(doc, binary, idx, pos):
        ii = accessor(doc, binary, idx).astype(np.int64).reshape(-1, 3)
        pp = np.round(accessor(doc, binary, pos), 5)
        tris = [tuple(sorted(map(tuple, pp[t]))) for t in ii]
        return sorted(tris)

    reordered = 0
    worst, worst_at = 0.0, None
    for i in range(len(ja["accessors"])):
        x, y = accessor(ja, ba, i), accessor(jb, bb, i)
        if x.shape != y.shape:
            worst, worst_at = float("inf"), i
            break
        d = float(np.max(np.abs(x - y))) if x.size else 0.0
        if d > 1e-5 and i in index_of and triangles(ja, ba, i, index_of[i]) == triangles(jb, bb, i, index_of[i]):
            reordered += 1
            continue
        if d > worst:
            worst, worst_at = d, i
    out["reordered_index_buffers"] = reordered
    def image_hashes(doc, binary):
        hashes = []
        for img in doc.get("images", []):
            v = doc["bufferViews"][img["bufferView"]] if "bufferView" in img else None
            raw = binary[v.get("byteOffset", 0): v.get("byteOffset", 0) + v["byteLength"]] if v else img.get("uri", "").encode()
            hashes.append(hashlib.sha256(raw).hexdigest())
        return hashes

    img_same = image_hashes(ja, ba) == image_hashes(jb, bb)
    out["max_accessor_diff"] = worst
    out["worst_accessor"] = worst_at
    out["images_same"] = img_same
    out["level"] = "numeric" if worst <= 1e-5 else "structure"
    return out


def compare_png(a, b):
    from PIL import Image
    x = np.asarray(Image.open(a).convert("RGBA"), dtype=np.int16)
    y = np.asarray(Image.open(b).convert("RGBA"), dtype=np.int16)
    if x.shape != y.shape:
        return {"a": a, "b": b, "same_size": False}
    d = np.abs(x - y)
    return {"a": a, "b": b, "identical": bool(d.max() == 0), "max": int(d.max()), "mean": round(float(d.mean()), 3),
            "pixels_over_16": round(float((d.max(axis=2) > 16).mean()) * 100, 3)}


if __name__ == "__main__":
    if sys.argv[1] == "--png":
        print(json.dumps(compare_png(sys.argv[2], sys.argv[3])))
    else:
        print(json.dumps(compare(sys.argv[1], sys.argv[2])))
