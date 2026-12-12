/* geo.js — projection, path building, point-in-polygon, hex grid, colour scales. */
(function () {
  const Atlas = (window.Atlas = window.Atlas || {});

  const R_EARTH = 6371.0088;
  const EG_BBOX = { w: 24.55, s: 21.85, e: 37.05, n: 31.8 };

  /** Mercator y, in degrees, so x and y share a unit. */
  function mercY(lat) {
    const clamped = Math.max(-85, Math.min(85, lat));
    return (Math.log(Math.tan(Math.PI / 4 + (clamped * Math.PI) / 360)) * 180) / Math.PI;
  }
  /** Projected coordinate: x = longitude, y = -mercator(lat) (north is up). */
  function project(lon, lat) { return [lon, -mercY(lat)]; }
  function unproject(x, y) {
    const lat = (2 * Math.atan(Math.exp(((-y) * Math.PI) / 180)) - Math.PI / 2) * (180 / Math.PI);
    return [x, lat];
  }

  /** SVG path for one ring (already projected). */
  function ringPath(ring, P) {
    let d = '';
    for (let i = 0; i < ring.length; i++) {
      const [x, y] = P(ring[i][0], ring[i][1]);
      d += (i ? 'L' : 'M') + x.toFixed(4) + ' ' + y.toFixed(4);
    }
    return d + 'Z';
  }

  function geometryPath(geom, P) {
    const polys = geom.type === 'MultiPolygon' ? geom.coordinates : [geom.coordinates];
    let d = '';
    for (const poly of polys) for (const ring of poly) d += ringPath(ring, P);
    return d;
  }

  function pointInRing(pt, ring) {
    const [x, y] = pt;
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  function pointInGeometry(pt, geom) {
    const polys = geom.type === 'MultiPolygon' ? geom.coordinates : [geom.coordinates];
    for (const poly of polys) {
      if (!pointInRing(pt, poly[0])) continue;
      let hole = false;
      for (let i = 1; i < poly.length; i++) if (pointInRing(pt, poly[i])) hole = true;
      if (!hole) return true;
    }
    return false;
  }

  /** Pointy-top hex grid in projected space. Returns {lon, lat, code, key}. */
  function bboxOfGeometry(geom) {
    const polys = geom.type === 'MultiPolygon' ? geom.coordinates : [geom.coordinates];
    let w = 180, s = 90, e = -180, n = -90;
    for (const poly of polys) for (const ring of poly) for (const [lon, lat] of ring) {
      if (lon < w) w = lon; if (lon > e) e = lon;
      if (lat < s) s = lat; if (lat > n) n = lat;
    }
    return [w, s, e, n];
  }

  function hexGrid(radius, features, bbox) {
    const cells = [];
    const boxes = features.map((f) => [f, bboxOfGeometry(f.geometry)]);
    const dx = Math.sqrt(3) * radius;
    const dy = 1.5 * radius;
    const y0 = mercY(bbox.n) + radius;   // projected y is negative-down
    const y1 = mercY(bbox.s) - radius;
    const x0 = bbox.w - dx;
    const x1 = bbox.e + dx;
    let row = 0;
    for (let my = y0; my >= y1; my -= dy, row++) {
      const offset = row % 2 ? dx / 2 : 0;
      for (let x = x0 + offset; x <= x1; x += dx) {
        const lon = x, lat = unproject(0, -my)[1];
        if (lat > bbox.n || lat < bbox.s) continue;
        let code = null;
        for (const [f, b] of boxes) {
          if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue;
          if (pointInGeometry([lon, lat], f.geometry)) { code = f.properties.code; break; }
        }
        if (!code) continue;
        cells.push({ lon: round(lon, 4), lat: round(lat, 4), code, r: radius });
      }
    }
    return cells;
  }

  function round(v, d) { const m = 10 ** d; return Math.round(v * m) / m; }

  /** Hexagon outline in projected space around a centre. */
  function hexPath(cx, cy, r) {
    let d = '';
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 180) * (60 * i - 30);
      const x = cx + r * Math.cos(a);
      const y = cy + r * Math.sin(a);
      d += (i ? 'L' : 'M') + x.toFixed(4) + ' ' + y.toFixed(4);
    }
    return d + 'Z';
  }

  /* ---------------------------------------------------------- colour scale */

  // Nile green → papyrus gold: reads well on a dark base and stays ordered.
  const RAMP = ['#123742', '#155d67', '#2b8a7d', '#6fa356', '#bda244', '#e8cf7a'];

  function hex2rgb(h) {
    return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  }
  function rampColor(t) {
    const n = RAMP.length - 1;
    const x = Math.max(0, Math.min(1, t)) * n;
    const i = Math.min(n - 1, Math.floor(x));
    const f = x - i;
    const a = hex2rgb(RAMP[i]), b = hex2rgb(RAMP[i + 1]);
    const c = a.map((v, k) => Math.round(v + (b[k] - v) * f));
    return 'rgb(' + c.join(',') + ')';
  }

  /**
   * Build a colour scale for a list of values.
   * kind: 'linear' | 'sqrt' | 'log'
   */
  function colorScale(values, kind) {
    const clean = values.filter((v) => v !== null && v !== undefined && Number.isFinite(v));
    if (!clean.length) return { fn: () => '#2a2f36', min: 0, max: 0 };
    const min = Math.min(...clean);
    const max = Math.max(...clean);
    const tf = kind === 'log'
      ? (v) => Math.log10(Math.max(v, 1))
      : kind === 'sqrt' ? (v) => Math.sqrt(Math.max(v, 0)) : (v) => v;
    const tmin = tf(min), tmax = tf(max);
    const span = tmax - tmin || 1;
    return {
      min, max,
      fn(v) {
        if (v === null || v === undefined || !Number.isFinite(v)) return '#2a2f36';
        return rampColor((tf(v) - tmin) / span);
      },
    };
  }

  /* --------------------------------------------------------------- search */

  /** Fold Arabic orthography and Latin case so search is forgiving. */
  function norm(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g, '') // harakat
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/[^\p{L}\p{N} ]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  Atlas.geo = {
    EG_BBOX, project, unproject, mercY, ringPath, geometryPath,
    pointInRing, pointInGeometry, hexGrid, hexPath, colorScale, rampColor, norm, round, RAMP,
  };
})();
