const near = A.MAP.colliders.filter(c => c.t === 0 && c.x1 > 15 && c.x0 < 20 && c.z1 > -15.5 && c.z0 < -9.5).map(c => [c.x0, c.y0, c.z0, c.x1, c.y1, c.z1, c.stand]);
const out = [];
for (const z of [-13.3, -12.5, -11.5]) { out.push([z, A.blockedAt(18.4, z, 0, 1.8, 0.34), A.blockedAt(17.9, z, 0, 1.8, 0.34), A.blockedAt(17, z, 0, 1.8, 0.34), A.floorAt(17.9, z, 0, 0.29).y]); }
return { near, out };
