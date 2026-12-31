#!/usr/bin/env python3
"""Mesh a sculpted model: python3 build.py <model> [part ...] [--h 0.5] [--out DIR]

Writes one set of raw files per part (vertices, triangles, normals, a material per triangle) and a
manifest, for simplify.mjs to reduce and bake. Parts are meshed in parallel.
"""
import sys, os, json, time, importlib, argparse
import numpy as np
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "models"))
import mesher


def load(name):
    return importlib.import_module(name).model()


def work(job):
    name, pi, hscale, out = job
    m = load(name)
    p = m["parts"][pi]
    t0 = time.time()
    h = p.get("h", 0.5) * hscale
    V, T, N, st = mesher.mesh(p["sdf"], h, half=p.get("half", False))
    M = mesher.assign(V, T, p.get("mat", 0), p.get("rules"), tol=max(0.2, h * 0.6))
    base = os.path.join(out, p["name"])
    V.tofile(base + ".v.f32"); T.astype(np.uint32).tofile(base + ".t.u32"); N.tofile(base + ".n.f32"); M.tofile(base + ".m.u8")
    return dict(name=p["name"], nv=len(V), nt=len(T), h=h, secs=round(time.time() - t0, 1), evaluated=st["evaluated"], nodes=st["nodes"],
                lo=[float(v) for v in V.min(0)], hi=[float(v) for v in V.max(0)])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("model"); ap.add_argument("parts", nargs="*")
    ap.add_argument("--h", type=float, default=1.0, help="multiply every part's grid spacing (2 = quick preview)")
    ap.add_argument("--out", default=os.path.join(HERE, "..", "..", "shots", "sculpt", "raw"))
    ap.add_argument("--jobs", type=int, default=4)
    a = ap.parse_args()
    m = load(a.model)
    out = os.path.join(os.path.abspath(a.out), a.model)
    os.makedirs(out, exist_ok=True)
    jobs = [(a.model, i, a.h, out) for i, p in enumerate(m["parts"]) if not a.parts or p["name"] in a.parts]
    t0 = time.time()
    if a.jobs > 1 and len(jobs) > 1:
        import multiprocessing as mp
        with mp.get_context("fork").Pool(min(a.jobs, len(jobs))) as pool:
            res = pool.map(work, jobs, chunksize=1)
    else:
        res = [work(j) for j in jobs]
    man_path = os.path.join(out, "manifest.json")
    man = json.load(open(man_path)) if os.path.exists(man_path) and a.parts else {"parts": {}}
    man["model"] = a.model; man["info"] = m.get("info", {})
    keep = {p["name"] for p in m["parts"]}
    man["parts"] = {k: v for k, v in man["parts"].items() if k in keep}
    for p, r in zip([m["parts"][j[1]] for j in jobs], res):
        meta = {k: v for k, v in p.items() if k not in ("sdf", "rules")}
        meta.update(r)
        man["parts"][p["name"]] = meta
    man["order"] = [p["name"] for p in m["parts"]]
    json.dump(man, open(man_path, "w"), indent=1)
    for r in res:
        print("%-12s %8d tris  h=%.2f  %5.1fs  (%.1fM of %.1fM nodes)" % (r["name"], r["nt"], r["h"], r["secs"], r["evaluated"] / 1e6, r["nodes"] / 1e6))
    print("total %.1fs -> %s" % (time.time() - t0, out))


if __name__ == "__main__":
    main()
