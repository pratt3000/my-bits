
    /* ================================================================ *
     * NAVIGATION (bots)
     * A half-metre grid over the height field. Cells connect when the step between them is
     * walkable or a drop a person would take; paths are A* then pulled straight.
     * ================================================================ */
    const nav = (() => {
      const CS = 0.5, x0 = MAP.bounds.x0, z0 = MAP.bounds.z0;
      const W = Math.ceil((MAP.bounds.x1 - x0) / CS), Hh = Math.ceil((MAP.bounds.z1 - z0) / CS), N = W * Hh;
      const hgt = new Float32Array(N), ok = new Uint8Array(N);
      for (let k = 0; k < Hh; k++) for (let i = 0; i < W; i++) {
        const x = x0 + (i + 0.5) * CS, z = z0 + (k + 0.5) * CS, id = k * W + i;
        const h = floorAt(x, z, 5.0, 0.2).y;
        hgt[id] = h;
        ok[id] = blockedAt(x, z, h, BODY_H, BODY_R + 0.04) ? 0 : 1;
      }
      // Keep only what is reachable from a spawn (closed-off pockets confuse path targets).
      const cellOf = (x, z) => { const i = clamp(Math.floor((x - x0) / CS), 0, W - 1), k = clamp(Math.floor((z - z0) / CS), 0, Hh - 1); return k * W + i; };
      const canGo = (a, b) => ok[b] && (Math.abs(hgt[b] - hgt[a]) <= STEP_H || (hgt[a] - hgt[b] > 0 && hgt[a] - hgt[b] <= 3.3));
      const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
      const neighbours = (id, fn) => {
        const i = id % W, k = (id / W) | 0;
        for (let d = 0; d < 8; d++) {
          const ni = i + DIRS[d][0], nk = k + DIRS[d][1];
          if (ni < 0 || nk < 0 || ni >= W || nk >= Hh) continue;
          const nb = nk * W + ni;
          if (!canGo(id, nb)) continue;
          if (d >= 4 && (!canGo(id, k * W + ni) || !canGo(id, nk * W + i))) continue;
          fn(nb, DIRS[d][2] * CS + Math.max(0, hgt[id] - hgt[nb] - STEP_H) * 1.5);
        }
      };
      const reach = new Uint8Array(N);
      { const s = MAP.spawns.R[0], q = [cellOf(s.x, s.z)]; reach[q[0]] = 1; while (q.length) { const c = q.pop(); neighbours(c, (nb) => { if (!reach[nb]) { reach[nb] = 1; q.push(nb); } }); } }
      for (let i = 0; i < N; i++) if (!reach[i]) ok[i] = 0;
      // Distance to the nearest wall, in cells, so paths keep off corners and bots can pick open spots.
      const clear = new Uint8Array(N);
      { const q = []; for (let i = 0; i < N; i++) if (!ok[i]) { clear[i] = 0; q.push(i); } else clear[i] = 255;
        for (let h = 0; h < q.length; h++) { const c = q[h], ci = c % W, ck = (c / W) | 0; for (let d = 0; d < 4; d++) { const ni = ci + DIRS[d][0], nk = ck + DIRS[d][1]; if (ni < 0 || nk < 0 || ni >= W || nk >= Hh) continue; const nb = nk * W + ni; if (clear[nb] > clear[c] + 1) { clear[nb] = clear[c] + 1; q.push(nb); } } } }

      const gScore = new Float32Array(N), came = new Int32Array(N), mark = new Int32Array(N); let gen = 0;
      const heap = [];
      const hpush = (id, f) => { let i = heap.length; heap.push([f, id]); while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= f) break; heap[i] = heap[p]; i = p; } heap[i] = [f, id]; };
      const hpop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { let i = 0; const n = heap.length; for (;;) { let c = i * 2 + 1; if (c >= n) break; if (c + 1 < n && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= last[0]) break; heap[i] = heap[c]; i = c; } heap[i] = last; } return top; };
      function nearestOk(x, z) {
        const c = cellOf(x, z); if (ok[c]) return c;
        const ci = c % W, ck = (c / W) | 0; let best = -1, bd = 1e9;
        for (let r = 1; r < 14 && best < 0; r++) for (let dk = -r; dk <= r; dk++) for (let di = -r; di <= r; di++) { const ni = ci + di, nk = ck + dk; if (ni < 0 || nk < 0 || ni >= W || nk >= Hh) continue; const id = nk * W + ni; if (ok[id]) { const d = di * di + dk * dk; if (d < bd) { bd = d; best = id; } } }
        return best;
      }
      // Is the straight walk between two points clear and level enough?
      function walkable(ax, az, bx, bz) {
        const d = hypot2(bx - ax, bz - az), n = Math.max(1, Math.ceil(d / (CS * 0.5)));
        let prev = cellOf(ax, az);
        for (let i = 1; i <= n; i++) { const t = i / n, c = cellOf(ax + (bx - ax) * t, az + (bz - az) * t); if (c === prev) continue; if (!ok[c] || clear[c] < 2 || Math.abs(hgt[c] - hgt[prev]) > STEP_H) return false; prev = c; }
        return true;
      }
      // avoid(x, z) -> extra cost, lets a bot route around a watched lane.
      function path(ax, az, bx, bz, avoid) {
        const s = nearestOk(ax, az), g = nearestOk(bx, bz);
        if (s < 0 || g < 0) return null;
        gen++; heap.length = 0;
        const gi = g % W, gk = (g / W) | 0;
        const hfn = (id) => hypot2((id % W) - gi, ((id / W) | 0) - gk) * CS;
        gScore[s] = 0; mark[s] = gen; came[s] = -1; hpush(s, hfn(s));
        let found = false, guard = 0;
        while (heap.length && guard++ < 60000) {
          const cur = hpop()[1];
          if (cur === g) { found = true; break; }
          const gc = gScore[cur];
          neighbours(cur, (nb, cost) => {
            let c = cost + (clear[nb] < 2 ? 1.2 : clear[nb] < 3 ? 0.25 : 0);
            if (avoid) c += avoid(x0 + ((nb % W) + 0.5) * CS, z0 + (((nb / W) | 0) + 0.5) * CS);
            const ng = gc + c;
            if (mark[nb] !== gen || ng < gScore[nb]) { mark[nb] = gen; gScore[nb] = ng; came[nb] = cur; hpush(nb, ng + hfn(nb)); }
          });
        }
        if (!found) return null;
        const cells = []; for (let c = g; c !== -1; c = came[c]) cells.push(c);
        cells.reverse();
        const pts = cells.map(c => ({ x: x0 + ((c % W) + 0.5) * CS, z: z0 + (((c / W) | 0) + 0.5) * CS, y: hgt[c] }));
        // Pull the string: keep a point only when the next one cannot be walked to directly.
        const out = [pts[0]]; let a = 0;
        while (a < pts.length - 1) { let b = Math.min(pts.length - 1, a + 40); while (b > a + 1 && !walkable(pts[a].x, pts[a].z, pts[b].x, pts[b].z)) b--; out.push(pts[b]); a = b; }
        out.len = gScore[g];
        return out;
      }
      return { path, walkable, cellOf, ok, hgt, clear, W, Hh, CS, x0, z0, heightAt: (x, z) => hgt[cellOf(x, z)], isOk: (x, z) => !!ok[cellOf(x, z)] };
    })();
