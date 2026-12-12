/* app.js — state, data loading, wiring, search, tooltip, status bar. */
(function () {
  const Atlas = window.Atlas;
  const I = Atlas.i18n;
  const G = Atlas.geo;
  const UI = Atlas.ui;
  const t = (k) => I.t(k);

  const DATA_FILES = [
    'governorates.json', 'governorates.geojson', 'cities.json', 'airports.json',
    'ports.json', 'power-plants.json', 'sites.json', 'rivers.json',
    'national.json', 'sources.json',
  ];

  const state = {
    metric: 'pop2023',
    lang: 'ar',
    layers: {
      grid: true, borders: true, labels: true, rivers: true,
      cities: true, airports: false, ports: false, power: false, sites: false,
    },
    selection: null,
    nationalKey: 'population',
    tableSort: { key: 'pop2023', dir: 'desc' },
  };

  let data = null;
  let map = null;
  let metrics = [];
  let searchIndex = [];

  /* --------------------------------------------------------------- loading */

  async function loadData() {
    if (window.__ATLAS_DATA__) return window.__ATLAS_DATA__;
    const base = '../data/';
    const out = {};
    const results = await Promise.all(DATA_FILES.map(async (f) => {
      const res = await fetch(base + f);
      if (!res.ok) throw new Error(`${f}: HTTP ${res.status}`);
      return [f, await res.json()];
    }));
    for (const [f, json] of results) out[f] = json;
    return out;
  }

  function unpack(raw) {
    return {
      governorates: raw['governorates.json'],
      geojson: raw['governorates.geojson'],
      cities: raw['cities.json'],
      airports: raw['airports.json'],
      ports: raw['ports.json'],
      power: raw['power-plants.json'],
      sites: raw['sites.json'],
      rivers: raw['rivers.json'],
      national: raw['national.json'],
      sources: raw['sources.json'],
      retrieved: raw['sources.json'].retrieved,
      built: raw['sources.json'].built_at,
    };
  }

  /* --------------------------------------------------------------- metrics */

  function buildMetricDefs() {
    const def = (id, get, scale, unit, src) => ({
      id, get, scale, unit, src,
      format(v) { return I.format(v, unit); },
      colorOf(g) { return this._scale ? this._scale.fn(get(g)) : '#2a2f36'; },
    });
    return [
      def('pop2023', (g) => g.pop_2023, 'sqrt', 'person', ['citypopulation']),
      def('pop2017', (g) => g.pop_2017, 'sqrt', 'person', ['citypopulation']),
      def('pop2006', (g) => g.pop_2006, 'sqrt', 'person', ['citypopulation']),
      def('pop1996', (g) => g.pop_1996, 'sqrt', 'person', ['citypopulation']),
      def('density', (g) => g.density_2023, 'log', 'perKm2', ['citypopulation', 'wikipedia-subdivisions']),
      def('area', (g) => g.area_km2, 'log', 'km2', ['wikipedia-subdivisions']),
      def('growth', (g) => g.growth_1723_pct, 'linear', 'pct', ['citypopulation']),
      def('share', (g) => g.share_2023, 'linear', 'pct', ['citypopulation']),
      def('power', (g) => g.power_mw, 'sqrt', 'mw', ['gppd']),
      def('sites', (g) => g.counts.sites, 'sqrt', 'count', ['pleiades']),
      def('airports', (g) => g.counts.airports, 'linear', 'count', ['ourairports']),
      def('cities', (g) => g.counts.cities, 'linear', 'count', ['ne']),
    ];
  }

  const currentMetric = () => metrics.find((m) => m.id === state.metric) || metrics[0];

  function refreshMetricScale() {
    const m = currentMetric();
    m._scale = G.colorScale(data.governorates.items.map(m.get), m.scale);
    return m._scale;
  }

  /* ----------------------------------------------------------------- render */

  function renderAll() {
    UI.applyI18n();
    document.getElementById('btn-lang').textContent = t('app.lang');
    UI.buildMetrics(document.getElementById('metric'), metrics, state.metric, onMetricChange);
    UI.buildTimeline(document.getElementById('timeline'), [
      { label: '1996', metric: 'pop1996' },
      { label: '2006', metric: 'pop2006' },
      { label: '2017', metric: 'pop2017' },
      { label: '2023', metric: 'pop2023' },
    ], state.metric, (id) => {
      document.getElementById('metric').value = id;
      onMetricChange(id);
    });
    UI.buildLayers(document.getElementById('layers'), state.layers, layerCounts(), onLayerChange);
    renderMetricSide();
    UI.renderDetail(document.getElementById('detail'), state.selection, {
      data, sources: data.sources,
      onFocus: (g) => map.focus(g.centroid[0], g.centroid[1], 3.2),
      onPickGov: (code) => select({ type: 'gov', code }),
    });
    UI.renderNational(
      document.getElementById('national-pick'), document.getElementById('national'),
      data.national.indicators, state.nationalKey,
      (key) => { state.nationalKey = key; renderNational(); },
    );
    map.setLayers(state.layers);
    map.paint();
    refreshLabels();
    renderStatus();
  }

  function renderMetricSide() {
    const m = currentMetric();
    const scale = refreshMetricScale();
    document.getElementById('metric-note').textContent = t('metric.note.' + m.id);
    UI.renderLegend(document.getElementById('legend'), scale, m);
    UI.renderRank(document.getElementById('rank'), data.governorates.items, m,
      state.selection && state.selection.type === 'gov' ? state.selection.code : null,
      (code) => select({ type: 'gov', code }, true));
  }

  function renderNational() {
    UI.renderNational(
      document.getElementById('national-pick'), document.getElementById('national'),
      data.national.indicators, state.nationalKey,
      (key) => { state.nationalKey = key; renderNational(); },
    );
  }

  function refreshLabels() {
    for (const g of data.governorates.items) {
      if (g._label) g._label.textContent = I.pick(g, 'name');
    }
  }

  function layerCounts() {
    return {
      rivers: data.rivers.lines.length + data.rivers.lakes.length,
      cities: data.cities.items.length,
      airports: data.airports.items.length,
      ports: data.ports.items.length,
      power: data.power.items.length,
      sites: data.sites.items.length,
    };
  }

  function renderStatus() {
    if (!map || !data) return;
    const counts = layerCounts();
    let visible = 0, total = 0;
    for (const k of ['cities', 'airports', 'ports', 'power', 'sites']) {
      total += counts[k];
      if (state.layers[k]) visible += counts[k];
    }
    const shown = visible + data.governorates.items.length;
    const all = total + data.governorates.items.length;
    document.getElementById('status-visible').textContent =
      `${t('status.visible')}: ${I.num(shown)} ${t('status.of')} ${I.num(all)}`;
    document.getElementById('status-zoom').textContent =
      `${t('status.zoom')} ${I.num(map.zoomLevel(), 1)}×`;
    document.getElementById('status-built').textContent =
      `${t('status.data')} ${data.retrieved} · ${t('status.built')} ${data.built}`;
  }

  /* ---------------------------------------------------------------- actions */

  function onMetricChange(id) {
    state.metric = id;
    const m = currentMetric();
    refreshMetricScale();
    map.setMetric(m);
    renderMetricSide();
    renderStatus();
  }

  function onLayerChange(key, on) {
    state.layers[key] = on;
    map.setLayers(state.layers);
    renderStatus();
  }

  function select(sel, focus) {
    state.selection = sel;
    if (sel && sel.type === 'gov') {
      map.select(sel);
      if (focus) {
        const g = data.governorates.items.find((x) => x.code === sel.code);
        if (g) map.focus(g.centroid[0], g.centroid[1], 3.2);
      }
    } else if (sel) {
      map.select(sel);
      map.focus(sel.item.lon, sel.item.lat, 3.5);
    } else {
      map.select(null);
    }
    UI.renderDetail(document.getElementById('detail'), state.selection, {
      data, sources: data.sources,
      onFocus: (g) => map.focus(g.centroid[0], g.centroid[1], 3.2),
      onPickGov: (code) => select({ type: 'gov', code }, true),
    });
    renderMetricSide();
  }

  /* ---------------------------------------------------------------- tooltip */

  function showTooltip(hit, ev) {
    const tip = document.getElementById('tooltip');
    if (!hit || !ev) { tip.hidden = true; return; }
    const m = currentMetric();
    let html = '';
    if (hit.kind === 'gov') {
      const g = hit.gov;
      html = `<b>${UI.escapeHtml(I.pick(g, 'name'))}</b><br>
        <span class="tt-sub">${t('metric.' + m.id)}</span><br>${m.format(m.get(g))}`;
    } else {
      const it = hit.item;
      const gov = data.governorates.items.find((g) => g.code === it.code);
      const sub = gov ? I.pick(gov, 'name') : '';
      let detail = '';
      if (hit.kind === 'power') detail = `${I.num(it.mw, 1)} ${t('unit.mw')} · ${it.fuel}`;
      else if (hit.kind === 'sites') detail = `${t('cat.' + it.category)}${it.type ? ' · ' + it.type : ''}`;
      else if (hit.kind === 'airports') detail = it.iata ? `IATA ${it.iata}` : t('air.' + it.type);
      else if (hit.kind === 'ports') detail = it.locode;
      else if (hit.kind === 'cities') detail = it.pop ? I.num(it.pop) + ' ' + t('unit.person') : '';
      html = `<b>${UI.escapeHtml(it.name)}</b><br><span class="tt-sub">${UI.escapeHtml(detail)}</span><br>${UI.escapeHtml(sub)}`;
    }
    tip.innerHTML = html;
    tip.hidden = false;
    const wrap = document.getElementById('mapwrap').getBoundingClientRect();
    const x = ev.clientX - wrap.left, y = ev.clientY - wrap.top;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    let left = x + 14, top = y + 14;
    if (left + w > wrap.width - 8) left = x - w - 14;
    if (top + h > wrap.height - 8) top = y - h - 14;
    tip.style.left = Math.max(6, left) + 'px';
    tip.style.top = Math.max(6, top) + 'px';
  }

  /* ----------------------------------------------------------------- search */

  function buildSearchIndex() {
    const idx = [];
    for (const g of data.governorates.items) {
      idx.push({
        kind: 'gov', label: I.pick(g, 'name'), alt: g.name_ar + ' ' + g.name_en + ' ' + g.capital_ar + ' ' + g.capital_en,
        sub: I.pick(g, 'capital'), lon: g.centroid[0], lat: g.centroid[1],
        sel: { type: 'gov', code: g.code }, focus: 3,
      });
    }
    const point = (kind, items, subFn, focus) => {
      for (const it of items) {
        const g = data.governorates.items.find((x) => x.code === it.code);
        idx.push({
          kind, label: it.name, alt: it.name, sub: subFn(it, g),
          lon: it.lon, lat: it.lat, sel: { type: kind, item: it }, focus,
        });
      }
    };
    point('cities', data.cities.items, (it, g) => (g ? I.pick(g, 'name') : ''), 4);
    point('airports', data.airports.items, (it, g) => (it.iata ? it.iata + ' · ' : '') + (g ? I.pick(g, 'name') : ''), 5);
    point('ports', data.ports.items, (it) => it.locode, 5);
    point('power', data.power.items, (it, g) => `${it.mw} MW · ${g ? I.pick(g, 'name') : ''}`, 5);
    point('sites', data.sites.items, (it, g) => (g ? I.pick(g, 'name') : ''), 5);
    for (const e of idx) e._n = G.norm(e.label + ' ' + e.alt);
    searchIndex = idx;
  }

  function runSearch(q) {
    const box = document.getElementById('searchresults');
    const query = G.norm(q);
    if (query.length < 2) { box.hidden = true; return; }
    const hits = searchIndex
      .filter((e) => e._n.includes(query))
      .sort((a, b) => (a.kind === 'gov' ? -1 : 0) - (b.kind === 'gov' ? -1 : 0) || a.label.length - b.label.length)
      .slice(0, 14);
    if (!hits.length) {
      box.innerHTML = `<div class="sr-empty">${t('search.noResults')}</div>`;
      box.hidden = false;
      return;
    }
    const kindName = { gov: t('layers.labels'), cities: t('layers.cities'), airports: t('layers.airports'), ports: t('layers.ports'), power: t('layers.power'), sites: t('layers.sites') };
    box.innerHTML = hits.map((h, i) =>
      `<button type="button" class="sr-item" data-i="${i}">
        <span class="sr-kind">${UI.escapeHtml(kindName[h.kind] || h.kind)}</span>
        <span>${UI.escapeHtml(h.label)}</span>
        <span class="sr-sub">${UI.escapeHtml(h.sub || '')}</span>
      </button>`).join('');
    box.hidden = false;
    box.querySelectorAll('.sr-item').forEach((btn) => {
      btn.onclick = () => {
        const h = hits[Number(btn.dataset.i)];
        box.hidden = true;
        document.getElementById('search').value = '';
        if (h.sel.type === 'gov') select(h.sel, true);
        else select(h.sel);
      };
    });
  }

  /* ---------------------------------------------------------------- exports */

  function allPointsRows() {
    const rows = [];
    const gname = (code) => {
      const g = data.governorates.items.find((x) => x.code === code);
      return g ? I.pick(g, 'name') : '';
    };
    for (const c of data.cities.items) rows.push(['city', c.name, gname(c.code), c.lon, c.lat, c.pop ?? '', '']);
    for (const a of data.airports.items) rows.push(['airport', a.name, gname(a.code), a.lon, a.lat, a.iata, a.type]);
    for (const p of data.ports.items) rows.push(['port', p.name, gname(p.code), p.lon, p.lat, p.locode, p.function]);
    for (const p of data.power.items) rows.push(['power_plant', p.name, gname(p.code), p.lon, p.lat, p.mw, p.fuel]);
    for (const s of data.sites.items) rows.push(['ancient_site', s.name, gname(s.code), s.lon, s.lat, s.category, s.uri]);
    return rows;
  }

  function buildExportMenu(anchor) {
    const existing = document.getElementById('exportmenu');
    if (existing) { existing.remove(); return; }
    const menu = document.createElement('div');
    menu.id = 'exportmenu';
    menu.className = 'menu';
    const items = [
      [t('export.csv'), () => { UI.exportGovernorates(data.governorates.items); UI.toast(t('export.done')); }],
      [t('export.layer'), () => {
        UI.download(`egypt-atlas-points-${new Date().toISOString().slice(0, 10)}.csv`,
          UI.toCSV(['type', 'name', 'governorate', 'lon', 'lat', 'value', 'extra'], allPointsRows()),
          'text/csv;charset=utf-8');
        UI.toast(t('export.done'));
      }],
      [t('export.json'), () => {
        UI.download(`egypt-atlas-data-${new Date().toISOString().slice(0, 10)}.json`,
          JSON.stringify({
            governorates: data.governorates, cities: data.cities, airports: data.airports,
            ports: data.ports, power: data.power, sites: data.sites,
            rivers: data.rivers, national: data.national, sources: data.sources,
          }, null, 2), 'application/json');
        UI.toast(t('export.done'));
      }],
    ];
    for (const [label, fn] of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'menu-item';
      b.textContent = label;
      b.onclick = () => { menu.remove(); fn(); };
      menu.appendChild(b);
    }
    anchor.parentElement.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    const pr = anchor.parentElement.getBoundingClientRect();
    menu.style.top = (r.bottom - pr.top + 6) + 'px';
    menu.style.left = (r.left - pr.left) + 'px';
    setTimeout(() => {
      const close = (e) => {
        if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('pointerdown', close); }
      };
      document.addEventListener('pointerdown', close);
    }, 0);
  }

  /* ------------------------------------------------------------ scale bar */

  function updateScaleBar() {
    if (!map || !map.view) return;
    const el = document.getElementById('scalebar');
    const lat = 27;
    const kmPerPx = (map.view.w / map.W) * 111.32 * Math.cos((lat * Math.PI) / 180);
    const target = kmPerPx * 90;
    const nice = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000].reduce(
      (best, v) => (Math.abs(v - target) < Math.abs(best - target) ? v : best), 1);
    const px = nice / kmPerPx;
    el.innerHTML = `<i style="width:${px.toFixed(0)}px"></i><span>${I.num(nice)} ${t('unit.km2').replace('²', '')}</span>`;
  }

  /* ------------------------------------------------------------------- boot */

  async function boot() {
    try {
      const raw = await loadData();
      data = unpack(raw);
    } catch (err) {
      document.getElementById('mapwrap').innerHTML =
        `<div style="padding:24px;color:#dc8f7c">تعذّر تحميل البيانات: ${UI.escapeHtml(err.message)}</div>`;
      return;
    }

    let savedLang = null;
    try { savedLang = localStorage.getItem('atlas.lang'); } catch (e) { /* ignore */ }
    const qLang = new URLSearchParams(location.search).get('lang');
    state.lang = (qLang === 'en' || qLang === 'ar') ? qLang : (savedLang || 'ar');
    I.set(state.lang);

    metrics = buildMetricDefs();
    for (const m of metrics) m._scale = G.colorScale(data.governorates.items.map(m.get), m.scale);

    if (window.innerWidth <= 860) document.body.classList.add('panel-hidden');

    map = new Atlas.Map(document.getElementById('map'), {
      onSelect: (sel) => {
        if (!sel) { select(null); return; }
        if (sel.type === 'gov') select(sel);
        else select(sel);
      },
      onHover: showTooltip,
      onView: () => { renderStatus(); updateScaleBar(); },
    });

    map.setData({
      geojson: data.geojson,
      governorates: data.governorates,
      cities: data.cities,
      airports: data.airports,
      ports: data.ports,
      power: data.power,
      sites: data.sites,
      rivers: data.rivers,
    });
    map.setLayers(state.layers);
    map.setMetric(currentMetric());

    buildSearchIndex();
    renderAll();

    // start on the capital so the detail panel is not empty
    select({ type: 'gov', code: 'EG-C' });

    // ---- top bar
    document.getElementById('btn-lang').onclick = () => {
      state.lang = state.lang === 'ar' ? 'en' : 'ar';
      I.set(state.lang);
      metrics.forEach((m) => { m._scale = G.colorScale(data.governorates.items.map(m.get), m.scale); });
      renderAll();
    };
    document.getElementById('btn-export').onclick = (e) => buildExportMenu(e.currentTarget);
    document.getElementById('btn-sources').onclick = () => {
      UI.renderSources(document.getElementById('sources-body'), data.sources);
      document.getElementById('dlg-sources').showModal();
    };
    document.getElementById('btn-export-table').onclick = () => {
      UI.exportGovernorates(data.governorates.items);
      UI.toast(t('export.done'));
    };

    // table sorting (re-bind once, stable closure)
    const sortHandler = (key) => {
      state.tableSort = {
        key,
        dir: state.tableSort.key === key && state.tableSort.dir === 'desc' ? 'asc' : 'desc',
      };
      UI.renderTable(document.getElementById('table-body'), data.governorates.items,
        data.governorates.totals, state.tableSort, sortHandler);
    };
    document.getElementById('btn-table').onclick = () => {
      UI.renderTable(document.getElementById('table-body'), data.governorates.items,
        data.governorates.totals, state.tableSort, sortHandler);
      document.getElementById('dlg-table').showModal();
    };

    // ---- dialogs
    document.querySelectorAll('[data-close]').forEach((b) => {
      b.onclick = () => b.closest('dialog').close();
    });
    document.querySelectorAll('dialog').forEach((d) => {
      d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    });

    // ---- map controls
    document.getElementById('btn-zoom-in').onclick = () => map.zoomBy(1.6);
    document.getElementById('btn-zoom-out').onclick = () => map.zoomBy(1 / 1.6);
    document.getElementById('btn-reset').onclick = () => map.reset();
    document.getElementById('btn-panel').onclick = () => document.body.classList.toggle('panel-hidden');

    // ---- search
    const input = document.getElementById('search');
    let searchTimer = null;
    input.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => runSearch(input.value), 120);
    });
    input.addEventListener('focus', () => { if (input.value.trim().length >= 2) runSearch(input.value); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') document.getElementById('searchresults').hidden = true;
      if (e.key === '/' && document.activeElement !== input) { e.preventDefault(); input.focus(); }
    });
    document.addEventListener('pointerdown', (e) => {
      if (!e.target.closest('.searchwrap')) document.getElementById('searchresults').hidden = true;
    });

    // deep links: #table and #sources open those panels directly
    if (location.hash === '#sources') document.getElementById('btn-sources').click();
    if (location.hash === '#table') document.getElementById('btn-table').click();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
