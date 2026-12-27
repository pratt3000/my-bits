
    /* ================================================================ *
     * THE WORLD, BUILT FROM THE MAP DATA
     * ================================================================ */
    const SUN_DIR = V3(MAP.sun[0], MAP.sun[1], MAP.sun[2]).normalize();
    const world = { meshes: {}, dyes: [] };
    const DYE_HEX = [0x1d3f8f, 0xd9a21b, 0xa3261f, 0xe6e0cf];        // indigo, saffron, madder, lime
    function buildWorld() {
      const MAT_HEX = { paving: 0xb5a384, yardstone: 0xc2b396, tile: 0x9c5c3a, sandstone: 0xcfb588, plaster: 0xe8e0cc, wood: 0x7d5a38, limestone: 0xd6d0bf };
      for (const name of Object.keys(MAP.geo)) {
        const g = MAP.geo[name], geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(g.pos, 3));
        geo.setAttribute("normal", new THREE.BufferAttribute(g.nrm, 3));
        geo.setAttribute("uv", new THREE.BufferAttribute(g.uv, 2));
        geo.setAttribute("uv1", new THREE.BufferAttribute(g.uv2, 2));
        geo.setAttribute("color", new THREE.BufferAttribute(g.col, 3));
        geo.setIndex(new THREE.BufferAttribute(g.idx, 1));
        const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: MAT_HEX[name] || 0xcccccc, vertexColors: true }));
        mesh.matrixAutoUpdate = false; mesh.frustumCulled = false;
        scene.add(mesh); world.meshes[name] = mesh;
      }
      for (const p of MAP.props) if (p.type === "dye") {
        const m = new THREE.Mesh(new THREE.CircleGeometry(p.r, 24), new THREE.MeshLambertMaterial({ color: DYE_HEX[p.dye] }));
        m.rotation.x = -PI / 2; m.position.set(p.x, p.y, p.z); scene.add(m); world.dyes.push(m);
      }
      const under = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshBasicMaterial({ color: 0x15120f }));
      under.rotation.x = -PI / 2; under.position.y = -0.52; scene.add(under);
      scene.background = COL(0x8fb7e6);
      const hemi = new THREE.HemisphereLight(0xbfd6ff, 0xb39a78, 1.1); scene.add(hemi);
      const sun = new THREE.DirectionalLight(0xfff0d8, 2.6); sun.position.copy(SUN_DIR).multiplyScalar(60); scene.add(sun);
      world.hemi = hemi; world.sun = sun;
    }
