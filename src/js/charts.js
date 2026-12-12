/* charts.js — small dependency-free charts (HTML bars, SVG lines, donut, sparkline). */
(function () {
  const Atlas = (window.Atlas = window.Atlas || {});
  const NS = 'http://www.w3.org/2000/svg';
  const svgEl = (n, a, p) => {
    const e = document.createElementNS(NS, n);
    if (a) for (const k in a) e.setAttribute(k, a[k]);
    if (p) p.appendChild(e);
    return e;
  };

  /** Horizontal ranked bars as plain HTML, so they reflow with the panel. */
  function bars(container, rows, opts) {
    const o = Object.assign({ onPick: null, selected: null, format: (v) => v }, opts || {});
    container.innerHTML = '';
    const max = Math.max(...rows.map((r) => r.value || 0), 1);
    for (const r of rows) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rankrow' + (o.selected && o.selected === r.key ? ' is-selected' : '');
      b.innerHTML = `
        <span class="rankrow-name" title="${escapeAttr(r.label)}">${escapeHtml(r.label)}</span>
        <span class="rankrow-bar"><i style="width:${((r.value || 0) / max) * 100}%;background:${r.color || 'var(--gold)'}"></i></span>
        <span class="rankrow-val">${o.format(r.value)}</span>`;
      if (o.onPick) b.addEventListener('click', () => o.onPick(r.key, r));
      container.appendChild(b);
    }
  }

  /** Multi-series line chart. points: [[x, y], …] with numeric x. */
  function line(container, series, opts) {
    const o = Object.assign({
      width: 320, height: 150, padL: 38, padR: 10, padT: 12, padB: 22,
      xFormat: (v) => v, yFormat: (v) => v, area: false, dots: true,
    }, opts || {});
    container.innerHTML = '';
    const width = Math.max(200, Math.round(container.clientWidth || o.width));
    const svg = svgEl('svg', {
      viewBox: `0 0 ${width} ${o.height}`, class: 'chart-line',
    }, container);
    svg.style.width = '100%';
    svg.style.height = o.height + 'px';
    o.width = width;

    const all = series.flatMap((s) => s.points).filter((p) => Number.isFinite(p[1]));
    if (!all.length) return;
    const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
    let x0 = Math.min(...xs), x1 = Math.max(...xs);
    let y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (x0 === x1) { x0 -= 1; x1 += 1; }
    const pad = (y1 - y0) * 0.12 || Math.abs(y1) * 0.1 || 1;
    y0 = Math.max(0, y0 - pad); y1 = y1 + pad;

    const X = (v) => o.padL + ((v - x0) / (x1 - x0)) * (o.width - o.padL - o.padR);
    const Y = (v) => o.height - o.padB - ((v - y0) / (y1 - y0)) * (o.height - o.padT - o.padB);

    // grid + y ticks
    for (let i = 0; i <= 3; i++) {
      const v = y0 + ((y1 - y0) * i) / 3;
      const y = Y(v);
      svgEl('line', { x1: o.padL, x2: o.width - o.padR, y1: y, y2: y, stroke: 'rgba(255,255,255,0.08)' }, svg);
      const t = svgEl('text', {
        x: o.padL - 6, y: y + 3.5, 'text-anchor': 'end', class: 'chart-tick',
      }, svg);
      t.textContent = o.yFormat(v);
    }
    // x ticks (first, middle, last)
    const ticks = [x0, (x0 + x1) / 2, x1];
    for (const v of ticks) {
      const t = svgEl('text', {
        x: X(v), y: o.height - 6, 'text-anchor': 'middle', class: 'chart-tick',
      }, svg);
      t.textContent = o.xFormat(v);
    }

    for (const s of series) {
      const pts = s.points.filter((p) => Number.isFinite(p[1]));
      if (!pts.length) continue;
      const d = pts.map((p, i) => (i ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join('');
      if (o.area && series.length === 1) {
        svgEl('path', {
          d: d + `L${X(pts[pts.length - 1][0]).toFixed(1)} ${Y(y0)}L${X(pts[0][0]).toFixed(1)} ${Y(y0)}Z`,
          fill: s.color, 'fill-opacity': 0.16, stroke: 'none',
        }, svg);
      }
      svgEl('path', {
        d, fill: 'none', stroke: s.color, 'stroke-width': 2,
        'stroke-linejoin': 'round', 'stroke-linecap': 'round',
      }, svg);
      if (o.dots && pts.length <= 12) {
        for (const p of pts) svgEl('circle', { cx: X(p[0]), cy: Y(p[1]), r: 2.6, fill: s.color }, svg);
      }
    }
    return svg;
  }

  /** Donut chart. parts: [{label, value, color}] */
  function donut(container, parts, opts) {
    const o = Object.assign({ size: 148, thickness: 20, format: (v) => v, center: '' }, opts || {});
    container.innerHTML = '';
    const total = parts.reduce((s, p) => s + p.value, 0) || 1;
    const svg = svgEl('svg', { viewBox: `0 0 ${o.size} ${o.size}`, class: 'chart-donut' }, container);
    svg.style.width = o.size + 'px';
    const r = o.size / 2 - o.thickness / 2 - 2;
    const c = o.size / 2;
    let a0 = -Math.PI / 2;
    for (const p of parts) {
      const a1 = a0 + (p.value / total) * Math.PI * 2;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const x0 = c + r * Math.cos(a0), y0 = c + r * Math.sin(a0);
      const x1 = c + r * Math.cos(a1), y1 = c + r * Math.sin(a1);
      svgEl('path', {
        d: `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`,
        fill: 'none', stroke: p.color, 'stroke-width': o.thickness, 'stroke-linecap': 'butt',
      }, svg);
      a0 = a1;
    }
    if (o.center) {
      const t = svgEl('text', {
        x: c, y: c + 4, 'text-anchor': 'middle', class: 'donut-center',
      }, svg);
      t.textContent = o.center;
    }
    return svg;
  }

  function spark(container, values, opts) {
    const o = Object.assign({ width: 110, height: 30, color: 'var(--gold)' }, opts || {});
    const pts = values.filter((v) => Number.isFinite(v));
    if (pts.length < 2) return;
    const svg = svgEl('svg', { viewBox: `0 0 ${o.width} ${o.height}`, preserveAspectRatio: 'none', class: 'chart-spark' }, container);
    svg.style.width = '100%';
    const min = Math.min(...pts), max = Math.max(...pts);
    const span = max - min || 1;
    const d = pts.map((v, i) => {
      const x = (i / (pts.length - 1)) * o.width;
      const y = o.height - 2 - ((v - min) / span) * (o.height - 4);
      return (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
    }).join('');
    svgEl('path', { d, fill: 'none', stroke: o.color, 'stroke-width': 1.6 }, svg);
  }

  const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const escapeAttr = escapeHtml;

  Atlas.charts = { bars, line, donut, spark, escapeHtml };
})();
