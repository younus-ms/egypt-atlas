/* map.js — the SVG map: projection fit, zoom/pan, layers, hover and selection. */
(function () {
  const Atlas = (window.Atlas = window.Atlas || {});
  const G = Atlas.geo;

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const el = (name, attrs, parent) => {
    const n = document.createElementNS(SVG_NS, name);
    if (attrs) for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  };

  const FUEL_COLORS = {
    Gas: '#e0a94a', Oil: '#c4713f', Hydro: '#4fa3d1', Solar: '#f2d05a',
    Wind: '#7fc9a8', Coal: '#8a8f98', Biomass: '#9dbb61', Nuclear: '#b58fd6', Other: '#8a8f98',
  };
  const CAT_COLORS = {
    settlement: '#e6cf8b', religious: '#8fd0c9', funerary: '#c9a0d8',
    military: '#d98f7a', civic: '#7fb2e0', other: '#9aa4ad',
  };

  class AtlasMap {
    constructor(svg, opts = {}) {
      this.svg = svg;
      this.onSelect = opts.onSelect || (() => {});
      this.onHover = opts.onHover || (() => {});
      this.onView = opts.onView || (() => {});
      this.metric = null;
      this.layers = {};
      this.data = null;
      this.selection = null;
      this.view = null;
      this.W = 800; this.H = 600;

      svg.innerHTML = `
        <defs>
          <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="6" result="b"/>
            <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
          </filter>
          <pattern id="sea" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="8" stroke="#14212b" stroke-width="1.4"/>
          </pattern>
        </defs>
        <rect id="sea-bg" x="0" y="0" width="100%" height="100%" fill="url(#sea)" opacity="0.55"/>
        <g id="geo">
          <g id="lakes"></g>
          <g id="rivers"></g>
          <g id="hexes"></g>
          <g id="govs"></g>
          <g id="sel-halo"></g>
        </g>
        <g id="overlay">
          <g id="sites"></g>
          <g id="power"></g>
          <g id="ports"></g>
          <g id="airports"></g>
          <g id="cities"></g>
          <g id="labels"></g>
        </g>`;
      this.geoG = svg.querySelector('#geo');
      this.overlayG = svg.querySelector('#overlay');
      this.hexG = svg.querySelector('#hexes');
      this.govG = svg.querySelector('#govs');
      this.riverG = svg.querySelector('#rivers');
      this.lakeG = svg.querySelector('#lakes');
      this.haloG = svg.querySelector('#sel-halo');

      this._bindEvents();
      this._observeSize();
    }

    /* ------------------------------------------------------------- sizing */

    _observeSize() {
      const measure = () => {
        const r = this.svg.parentElement.getBoundingClientRect();
        if (!r.width || !r.height) return;
        const w = Math.max(320, Math.round(r.width));
        const h = Math.max(320, Math.round(r.height));
        const changed = w !== this.W || h !== this.H;
        this.W = w; this.H = h;
        this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
        if (!this.view) this.fit();
        else if (changed) {
          const cx = this.view.x + this.view.w / 2;
          const cy = this.view.y + this.view.h / 2;
          const zoom = this.base.w / this.view.w;
          const nw = this.base.w / zoom;
          const nh = nw / (w / h);
          this.view = { x: cx - nw / 2, y: cy - nh / 2, w: nw, h: nh };
          this._applyView();
        }
      };
      this._measure = measure;
      measure();
      if (window.ResizeObserver) new ResizeObserver(measure).observe(this.svg.parentElement);
      else window.addEventListener('resize', measure);
      requestAnimationFrame(measure);
    }

    get scale() { return this.view ? this.W / this.view.w : 1; }

    fit() {
      const [x0, y0] = G.project(G.EG_BBOX.w, G.EG_BBOX.n);
      const [x1, y1] = G.project(G.EG_BBOX.e, G.EG_BBOX.s);
      let w = (x1 - x0) * 1.04;
      let h = (y1 - y0) * 1.04;
      const aspect = this.W / this.H;
      if (w / h < aspect) w = h * aspect; else h = w / aspect;
      this.base = { x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - h / 2, w, h };
      this.view = { ...this.base };
      this._applyView();
    }

    reset() { this.fit(); }

    zoomBy(f, cx, cy) {
      const mx = cx === undefined ? this.W / 2 : cx;
      const my = cy === undefined ? this.H / 2 : cy;
      const s = this.scale;
      const px = this.view.x + mx / s;
      const py = this.view.y + my / s;
      let w = this.view.w / f;
      w = Math.min(this.base.w * 1.35, Math.max(this.base.w / 60, w));
      const h = w / (this.W / this.H);
      this.view = { x: px - mx / (this.W / w), y: py - my / (this.W / w), w, h };
      this._clampView();
      this._applyView();
    }

    _clampView() {
      const b = this.base;
      const padX = b.w * 0.25, padY = b.h * 0.25;
      const cx = this.view.x + this.view.w / 2;
      const cy = this.view.y + this.view.h / 2;
      const minX = b.x - padX, maxX = b.x + b.w + padX;
      const minY = b.y - padY, maxY = b.y + b.h + padY;
      const ccx = Math.min(maxX, Math.max(minX, cx));
      const ccy = Math.min(maxY, Math.max(minY, cy));
      this.view.x = ccx - this.view.w / 2;
      this.view.y = ccy - this.view.h / 2;
    }

    _applyView() {
      if (!this.view) return;
      const s = this.scale;
      this.geoG.setAttribute('transform', `translate(${-this.view.x * s} ${-this.view.y * s}) scale(${s})`);
      this._placeOverlay();
      this._updateLabelScale();
      this.onView(this.view, s);
    }

    toScreen(lon, lat) {
      const [px, py] = G.project(lon, lat);
      const s = this.scale;
      return [(px - this.view.x) * s, (py - this.view.y) * s];
    }

    /* --------------------------------------------------------------- data */

    setData(data) {
      this.data = data;
      this._buildGeo();
      this._buildOverlay();
      this._applyView();
    }

    _buildGeo() {
      const s = this.scale || 1;
      // lakes
      this.lakeG.innerHTML = '';
      for (const lake of this.data.rivers.lakes) {
        el('path', {
          d: G.ringPath(lake.ring, G.project),
          fill: '#1d4a63', stroke: '#2f6f8f', 'stroke-width': 0.6,
          'vector-effect': 'non-scaling-stroke', 'fill-opacity': 0.85,
        }, this.lakeG);
      }
      // rivers
      this.riverG.innerHTML = '';
      for (const line of this.data.rivers.lines) {
        let d = '';
        line.coords.forEach(([lon, lat], i) => {
          const [x, y] = G.project(lon, lat);
          d += (i ? 'L' : 'M') + x.toFixed(4) + ' ' + y.toFixed(4);
        });
        el('path', {
          d, fill: 'none', stroke: '#2f8fbf', 'stroke-width': 1.6,
          'stroke-linecap': 'round', 'stroke-linejoin': 'round',
          'vector-effect': 'non-scaling-stroke', 'stroke-opacity': 0.9,
        }, this.riverG);
      }
      // governorate polygons
      this.govG.innerHTML = '';
      this.govPaths = {};
      for (const f of this.data.geojson.features) {
        const p = el('path', {
          d: G.geometryPath(f.geometry, G.project),
          class: 'gov',
          'data-code': f.properties.code,
          'fill-rule': 'evenodd',
        }, this.govG);
        this.govPaths[f.properties.code] = p;
      }
      // hex grid
      this._buildHexes();
    }

    _buildHexes() {
      this.hexG.innerHTML = '';
      const radius = 0.2;
      const cells = G.hexGrid(radius, this.data.geojson.features, G.EG_BBOX);
      this.hexCells = cells;
      const frag = document.createDocumentFragment();
      for (const c of cells) {
        const [x, y] = G.project(c.lon, c.lat);
        const path = el('path', {
          d: G.hexPath(x, y, radius * 0.94),
          class: 'hex',
          'data-code': c.code,
          fill: '#22303a',
          stroke: '#0b141a',
          'stroke-width': 0.5,
          'vector-effect': 'non-scaling-stroke',
        });
        frag.appendChild(path);
        c.node = path;
      }
      this.hexG.appendChild(frag);
    }

    _buildOverlay() {
      const mk = (group, items, make) => {
        group.innerHTML = '';
        items.forEach((item, i) => {
          const node = make(item, i);
          node.dataset.layer = group.id;
          node.dataset.index = i;
          node.setAttribute('class', 'pt ' + (node.getAttribute('class') || ''));
          group.appendChild(node);
          item._node = node;
        });
      };

      const maxPop = Math.max(...this.data.cities.items.map((c) => c.pop || 0));
      mk(this.svg.querySelector('#cities'), this.data.cities.items, (c) => {
        const r = 2.2 + 4.6 * Math.sqrt((c.pop || 0) / (maxPop || 1));
        return el('circle', {
          r, fill: '#f3e6bd', stroke: '#0b141a', 'stroke-width': 1.2, cx: 0, cy: 0,
        });
      });

      mk(this.svg.querySelector('#airports'), this.data.airports.items, (a) => el('circle', {
        r: a.type === 'large' ? 4.2 : a.type === 'medium' ? 3.4 : 2.6,
        fill: a.scheduled ? '#8fd0c9' : 'none',
        stroke: '#8fd0c9', 'stroke-width': 1.4, cx: 0, cy: 0,
      }));

      mk(this.svg.querySelector('#ports'), this.data.ports.items, () => el('path', {
        d: 'M0 -4.2 L4.2 0 L0 4.2 L-4.2 0 Z', fill: '#7fb2e0',
        stroke: '#0b141a', 'stroke-width': 1,
      }));

      mk(this.svg.querySelector('#power'), this.data.power.items, (p) => el('circle', {
        r: 2 + 9 * Math.sqrt(p.mw / 4800),
        fill: FUEL_COLORS[p.fuel] || FUEL_COLORS.Other,
        'fill-opacity': 0.55,
        stroke: FUEL_COLORS[p.fuel] || FUEL_COLORS.Other,
        'stroke-width': 1.1, cx: 0, cy: 0,
      }));

      mk(this.svg.querySelector('#sites'), this.data.sites.items, (s2) => el('circle', {
        r: 2.2, fill: CAT_COLORS[s2.category] || CAT_COLORS.other,
        'fill-opacity': 0.8, cx: 0, cy: 0,
      }));

      // governorate labels live in the overlay so the font size stays constant
      const labelG = this.svg.querySelector('#labels');
      labelG.innerHTML = '';
      for (const g of this.data.governorates.items) {
        const t = el('text', {
          class: 'govlabel', 'data-code': g.code, 'text-anchor': 'middle',
          'dominant-baseline': 'middle',
        }, labelG);
        t.textContent = Atlas.i18n.pick(g, 'name');
        g._label = t;
      }
    }

    /* ------------------------------------------------------------ overlay */

    _placeOverlay() {
      if (!this.data || !this.view) return;
      const s = this.scale;
      const W = this.W, H = this.H, m = 40;
      const place = (item) => {
        const [x, y] = this.toScreen(item.lon, item.lat);
        if (x < -m || y < -m || x > W + m || y > H + m) {
          if (item._node) item._node.style.display = 'none';
          return;
        }
        if (item._node) {
          item._node.style.display = '';
          item._node.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
        }
      };
      this.data.cities.items.forEach(place);
      this.data.airports.items.forEach(place);
      this.data.ports.items.forEach(place);
      this.data.power.items.forEach(place);
      this.data.sites.items.forEach(place);
    }

    _updateLabelScale() {
      if (!this.data || !this.base || !this.view) return;
      const s = this.scale;
      const zoom = s / (this.W / this.base.w);
      const placed = [];
      const fits = (x, y, w, h) => {
        const r = [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
        for (const q of placed) {
          if (!(r[2] < q[0] || r[0] > q[2] || r[3] < q[1] || r[1] > q[3])) return null;
        }
        return r;
      };

      // governorate names first: the selected one wins, then the largest polygons
      const order = this.data.governorates.items
        .map((g) => ({
          g,
          sel: this.selection && this.selection.type === 'gov' && this.selection.code === g.code,
          area: (g.bbox[2] - g.bbox[0]) * (g.bbox[3] - g.bbox[1]),
        }))
        .sort((a, b) => (b.sel ? 1 : 0) - (a.sel ? 1 : 0) || b.area - a.area);

      for (const { g, sel } of order) {
        const t = g._label;
        if (!t) continue;
        const [x, y] = this.toScreen(g.centroid[0], g.centroid[1]);
        const bw = (g.bbox[2] - g.bbox[0]) * s;
        const label = t.textContent || '';
        const fs = Math.min(15, Math.max(10.5, Math.sqrt(Math.max(bw, 1)) * 0.95));
        const w = label.length * fs * 0.62;
        const h = fs * 1.25;
        const minBw = zoom > 2.2 ? 22 : 40;
        let visible = this.layers.labels !== false && bw > minBw && x > -60 && x < this.W + 60;
        let rect = null;
        if (visible) {
          rect = fits(x, y, w, h);
          if (!rect && !sel) visible = false;
          else if (rect) placed.push(rect);
        }
        t.style.display = visible ? '' : 'none';
        if (visible) {
          t.setAttribute('x', x.toFixed(1));
          t.setAttribute('y', y.toFixed(1));
          t.style.fontSize = fs.toFixed(1) + 'px';
        }
      }

      // city names: the biggest first, and more of them as you zoom in
      const minPop = zoom > 3.5 ? 60000 : zoom > 2 ? 250000 : 700000;
      const cities = [...this.data.cities.items].sort((a, b) => (b.pop || 0) - (a.pop || 0));
      for (const c of cities) {
        if (!c._labelNode) {
          const t = el('text', { class: 'citylabel', 'text-anchor': 'start' }, this.svg.querySelector('#cities'));
          t.textContent = c.name;
          c._labelNode = t;
        }
        const [x, y] = this.toScreen(c.lon, c.lat);
        const fs = 10.5;
        const w = c.name.length * fs * 0.58;
        let on = this.layers.cities !== false && (c.pop || 0) >= minPop &&
          x > -40 && x < this.W + 40 && y > -20 && y < this.H + 20;
        if (on) {
          const rect = fits(x + 6 + w / 2, y, w, fs * 1.2);
          if (!rect) on = false; else placed.push(rect);
        }
        c._labelNode.style.display = on ? '' : 'none';
        if (on) {
          c._labelNode.setAttribute('x', (x + 6).toFixed(1));
          c._labelNode.setAttribute('y', (y + 3.5).toFixed(1));
        }
      }
    }

    /* ------------------------------------------------------------ styling */

    setMetric(metric) {
      this.metric = metric;
      this.paint();
    }

    setLayers(layers) {
      this.layers = layers;
      this.svg.querySelector('#cities').style.display = layers.cities ? '' : 'none';
      this.svg.querySelector('#airports').style.display = layers.airports ? '' : 'none';
      this.svg.querySelector('#ports').style.display = layers.ports ? '' : 'none';
      this.svg.querySelector('#power').style.display = layers.power ? '' : 'none';
      this.svg.querySelector('#sites').style.display = layers.sites ? '' : 'none';
      this.riverG.style.display = layers.rivers ? '' : 'none';
      this.lakeG.style.display = layers.rivers ? '' : 'none';
      this.hexG.style.display = layers.grid ? '' : 'none';
      this.svg.querySelector('#labels').style.display = layers.labels ? '' : 'none';
      this.paint();
      this._updateLabelScale();
    }

    paint() {
      if (!this.data || !this.metric) return;
      const vals = this.data.governorates.items.map(this.metric.get);
      const scale = G.colorScale(vals, this.metric.scale);
      this.colorOf = {};
      for (const g of this.data.governorates.items) this.colorOf[g.code] = scale.fn(this.metric.get(g));
      const gridOn = this.layers.grid !== false;
      for (const g of this.data.governorates.items) {
        const path = this.govPaths[g.code];
        if (path) {
          path.setAttribute('fill', gridOn ? 'rgba(0,0,0,0)' : this.colorOf[g.code]);
          path.setAttribute('stroke', this.layers.borders === false ? 'none' : 'rgba(6,12,16,0.55)');
          path.setAttribute('stroke-width', 0.7);
          path.setAttribute('vector-effect', 'non-scaling-stroke');
        }
      }
      if (this.hexCells) {
        for (const c of this.hexCells) {
          c.node.setAttribute('fill', this.colorOf[c.code] || '#22303a');
        }
      }
      this._paintSelection();
    }

    select(sel) {
      this.selection = sel;
      this._paintSelection();
      this._updateLabelScale();
    }

    _paintSelection() {
      for (const g of this.data.governorates.items) {
        const path = this.govPaths[g.code];
        if (!path) continue;
        const on = this.selection && this.selection.type === 'gov' && this.selection.code === g.code;
        path.setAttribute('stroke', on ? '#ffe9a8' : (this.layers.borders === false ? 'none' : 'rgba(6,12,16,0.55)'));
        path.setAttribute('stroke-width', on ? 2.2 : 0.7);
        if (this.layers.grid === false) {
          path.setAttribute('fill-opacity', on ? 1 : 0.92);
        }
      }
      this.haloG.innerHTML = '';
      if (this.selection && this.selection.type === 'gov') {
        const path = this.govPaths[this.selection.code];
        if (path) {
          const clone = el('path', {
            d: path.getAttribute('d'), fill: 'none', stroke: '#ffe9a8',
            'stroke-width': 7, 'stroke-opacity': 0.22, 'stroke-linejoin': 'round',
            'vector-effect': 'non-scaling-stroke',
          }, this.haloG);
          clone.style.pointerEvents = 'none';
        }
      }
      // point markers of the selected feature
      const all = [].concat(
        this.data.cities.items, this.data.airports.items, this.data.ports.items,
        this.data.power.items, this.data.sites.items,
      );
      for (const it of all) {
        if (!it._node) continue;
        const on = this.selection && this.selection.type !== 'gov' && this.selection.item === it;
        it._node.classList.toggle('selected', !!on);
      }
    }

    focus(lon, lat, factor = 3) {
      const w = this.base.w / factor;
      const h = w / (this.W / this.H);
      const [px, py] = G.project(lon, lat);
      this.view = { x: px - w / 2, y: py - h / 2, w, h };
      this._clampView();
      this._applyView();
    }

    zoomLevel() {
      if (!this.base || !this.view) return 1;
      return Math.round((this.base.w / this.view.w) * 10) / 10;
    }

    /* ------------------------------------------------------------- events */

    _bindEvents() {
      const svg = this.svg;
      let dragging = false, moved = false, lx = 0, ly = 0;

      svg.addEventListener('wheel', (e) => {
        e.preventDefault();
        const rect = svg.getBoundingClientRect();
        const f = Math.exp(-e.deltaY * 0.0016);
        this.zoomBy(f, e.clientX - rect.left, e.clientY - rect.top);
      }, { passive: false });

      svg.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragging = true; moved = false;
        lx = e.clientX; ly = e.clientY;
        svg.setPointerCapture(e.pointerId);
        svg.classList.add('dragging');
      });

      svg.addEventListener('pointermove', (e) => {
        if (dragging) {
          const dx = e.clientX - lx, dy = e.clientY - ly;
          if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
          lx = e.clientX; ly = e.clientY;
          const s = this.scale;
          this.view.x -= dx / s; this.view.y -= dy / s;
          this._clampView();
          this._applyView();
          return;
        }
        const t = e.target;
        if (!t || !t.dataset) { this.onHover(null, e); return; }
        if (t.dataset.code && t.classList.contains('gov')) {
          const g = this.data.governorates.items.find((x) => x.code === t.dataset.code);
          this.onHover({ kind: 'gov', gov: g }, e);
        } else if (t.dataset.layer) {
          const list = this._layerItems(t.dataset.layer);
          const item = list && list[Number(t.dataset.index)];
          if (item) this.onHover({ kind: t.dataset.layer, item }, e);
          else this.onHover(null, e);
        } else this.onHover(null, e);
      });

      const end = (e) => {
        if (!dragging) return;
        dragging = false;
        svg.classList.remove('dragging');
        if (!moved) this._clickAt(e);
      };
      svg.addEventListener('pointerup', end);
      svg.addEventListener('pointercancel', () => { dragging = false; svg.classList.remove('dragging'); });
      svg.addEventListener('pointerleave', () => this.onHover(null, null));
      svg.addEventListener('dblclick', (e) => {
        const rect = svg.getBoundingClientRect();
        this.zoomBy(1.8, e.clientX - rect.left, e.clientY - rect.top);
      });
    }

    _layerItems(layer) {
      switch (layer) {
        case 'cities': return this.data.cities.items;
        case 'airports': return this.data.airports.items;
        case 'ports': return this.data.ports.items;
        case 'power': return this.data.power.items;
        case 'sites': return this.data.sites.items;
        default: return null;
      }
    }

    _clickAt(e) {
      const t = e.target;
      if (!t || !t.dataset) { this.onSelect(null); return; }
      if (t.dataset.code && t.classList.contains('gov')) {
        this.onSelect({ type: 'gov', code: t.dataset.code });
      } else if (t.dataset.code && t.classList.contains('hex')) {
        this.onSelect({ type: 'gov', code: t.dataset.code });
      } else if (t.dataset.layer) {
        const list = this._layerItems(t.dataset.layer);
        const item = list && list[Number(t.dataset.index)];
        if (item) this.onSelect({ type: t.dataset.layer, item });
      } else {
        this.onSelect(null);
      }
    }
  }

  Atlas.Map = AtlasMap;
  Atlas.FUEL_COLORS = FUEL_COLORS;
  Atlas.CAT_COLORS = CAT_COLORS;
})();
