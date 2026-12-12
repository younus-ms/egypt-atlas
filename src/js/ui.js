/* ui.js — sidebar widgets, detail panel, dialogs, table and exports. */
(function () {
  const Atlas = (window.Atlas = window.Atlas || {});
  const I = Atlas.i18n;
  const C = Atlas.charts;
  const esc = C.escapeHtml;

  const t = (k) => I.t(k);

  /* ------------------------------------------------------------ static text */

  function applyI18n(root = document) {
    root.querySelectorAll('[data-i18n]').forEach((n) => { n.textContent = t(n.dataset.i18n); });
    root.querySelectorAll('[data-i18n-ph]').forEach((n) => { n.placeholder = t(n.dataset.i18nPh); });
    root.querySelectorAll('[data-i18n-title]').forEach((n) => { n.title = t(n.dataset.i18nTitle); });
  }

  /* ----------------------------------------------------------------- selects */

  function buildMetrics(select, metrics, current, onChange) {
    select.innerHTML = '';
    for (const m of metrics) {
      const o = document.createElement('option');
      o.value = m.id;
      o.textContent = t('metric.' + m.id);
      if (m.id === current) o.selected = true;
      select.appendChild(o);
    }
    select.onchange = () => onChange(select.value);
  }

  function buildTimeline(container, years, current, onPick) {
    container.innerHTML = '';
    for (const y of years) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tchip' + (y.metric === current ? ' is-on' : '');
      b.textContent = y.label;
      b.onclick = () => onPick(y.metric);
      container.appendChild(b);
    }
  }

  function buildLayers(container, layers, counts, onChange) {
    container.innerHTML = '';
    for (const key of Object.keys(layers)) {
      const label = document.createElement('label');
      label.className = 'layer-toggle';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = layers[key];
      input.onchange = () => onChange(key, input.checked);
      const span = document.createElement('span');
      span.textContent = t('layers.' + key);
      label.append(input, span);
      if (counts && counts[key] != null) {
        const c = document.createElement('span');
        c.className = 'layer-count';
        c.textContent = I.num(counts[key]);
        label.append(c);
      }
      container.appendChild(label);
    }
  }

  /* ------------------------------------------------------------------ legend */

  function renderLegend(container, scale, metric) {
    const extra = [];
    if (metric.unit === 'mw') extra.push(`<span class="legend-chip">${t('legend.sizePower')}</span>`);
    if (metric.id === 'sites') {
      for (const k of ['settlement', 'religious', 'funerary', 'military', 'civic', 'other']) {
        extra.push(`<span class="legend-chip"><i class="legend-dot" style="background:${Atlas.CAT_COLORS[k]}"></i>${t('cat.' + k)}</span>`);
      }
    }
    container.innerHTML = `
      <div class="legend-bar"></div>
      <div class="legend-scale">
        <span>${metric.format(scale.min)}</span>
        <span>${metric.format(scale.max)}</span>
      </div>
      <div class="legend-extra">${extra.join('')}</div>`;
  }

  /* -------------------------------------------------------------------- rank */

  function renderRank(container, items, metric, selectedCode, onPick) {
    const rows = items
      .map((g) => ({
        key: g.code,
        label: I.pick(g, 'name'),
        value: metric.get(g),
        color: metric.colorOf ? metric.colorOf(g) : undefined,
      }))
      .sort((a, b) => (b.value || 0) - (a.value || 0));
    C.bars(container, rows, {
      selected: selectedCode,
      format: (v) => metric.format(v),
      onPick,
    });
  }

  /* ------------------------------------------------------------------ detail */

  function statTile(label, value, unit) {
    return `<div class="tile"><span class="tile-label">${esc(label)}</span>
      <span class="tile-value">${value}</span> <span class="tile-unit">${esc(unit || '')}</span></div>`;
  }

  function sourceChips(ids, sources) {
    if (!ids || !ids.length) return '';
    const items = sources.items.filter((s) => ids.includes(s.id));
    return `<div class="srcchips">${items.map((s) =>
      `<a class="srchip" data-status="${s.status}" href="${esc(s.url)}" target="_blank" rel="noopener">${esc(I.pick(s, 'name').split('—')[0].trim())}</a>`).join('')}</div>`;
  }

  function renderDetail(container, sel, ctx) {
    const { data, sources, onPickGov, onFocus } = ctx;
    if (!sel) {
      container.innerHTML = `<p class="detail-empty">${t('detail.empty')}</p>`;
      return;
    }

    if (sel.type === 'gov') {
      const g = data.governorates.items.find((x) => x.code === sel.code);
      if (!g) return;
      const history = [[1996, g.pop_1996], [2006, g.pop_2006], [2017, g.pop_2017], [2023, g.pop_2023]];
      const delta = Math.abs(g.area_delta_pct);
      const areaWarn = delta >= 15
        ? `<div class="area-warn">${t('detail.areaNote')} (${I.num(g.area_delta_pct, 1)}%)</div>` : '';
      container.innerHTML = `
        <div class="detail-head">
          <h3>${esc(I.pick(g, 'name'))}</h3>
          <span class="detail-code">${esc(g.code)}</span>
        </div>
        <div class="tiles">
          ${statTile(t('detail.pop') + ' 2023', I.compact(g.pop_2023), t('unit.person'))}
          ${statTile(t('detail.density'), I.num(g.density_2023), t('unit.perKm2'))}
          ${statTile(t('detail.area'), I.num(g.area_km2), t('unit.km2'))}
          ${statTile(t('detail.growth'), I.num(g.growth_1723_pct, 1) + '%', '')}
        </div>
        <dl class="kv">
          <dt>${t('detail.capital')}</dt><dd>${esc(I.pick(g, 'capital'))}</dd>
          <dt>${t('detail.region')}</dt><dd>${esc(I.pick(g, 'region'))}</dd>
          <dt>${t('detail.share')}</dt><dd>${I.num(g.share_2023, 2)}%</dd>
          <dt>${t('detail.areaGeom')}</dt><dd>${I.num(g.area_geom_km2)} ${t('unit.km2')}</dd>
          <dt>${t('detail.power')}</dt><dd>${I.num(g.power_mw, 1)} ${t('unit.mw')}</dd>
        </dl>
        ${areaWarn}
        <h3 style="font-size:12px;margin:12px 0 2px;color:var(--gold-soft)">${t('detail.history')}</h3>
        <div class="detail-chart" id="detail-history"></div>
        <dl class="kv">
          <dt>${t('layers.cities')}</dt><dd>${I.num(g.counts.cities)}</dd>
          <dt>${t('layers.airports')}</dt><dd>${I.num(g.counts.airports)}</dd>
          <dt>${t('layers.ports')}</dt><dd>${I.num(g.counts.ports)}</dd>
          <dt>${t('layers.sites')}</dt><dd>${I.num(g.counts.sites)}</dd>
        </dl>
        <div class="srcchips"><a class="srchip" href="#" id="detail-focus">${t('map.zoomIn')}</a></div>
        <p class="note">${t('detail.sources')}</p>
        ${sourceChips(['citypopulation', 'wikipedia-subdivisions', 'geoboundaries', 'gppd', 'pleiades'], sources)}`;

      C.line(container.querySelector('#detail-history'), [
        { name: 'pop', color: '#e0b44a', points: history },
      ], {
        height: 120, area: true,
        xFormat: (v) => String(Math.round(v)),
        yFormat: (v) => I.compact(v),
      });
      const f = container.querySelector('#detail-focus');
      if (f) f.onclick = (e) => { e.preventDefault(); onFocus(g); };
      return;
    }

    // a point feature
    const it = sel.item;
    const gov = data.governorates.items.find((g) => g.code === it.code);
    const govName = gov ? I.pick(gov, 'name') : '—';
    let rows = '';
    let title = it.name || it.title || '—';
    let sub = '';
    let sourceIds = [];
    let link = '';

    if (sel.type === 'cities') {
      sourceIds = ['ne'];
      rows = `
        <dt>${t('detail.popCity')}</dt><dd>${it.pop ? I.num(it.pop) : '—'}</dd>
        <dt>${t('detail.capital')}</dt><dd>${esc(it.capital ? t('detail.yes') : t('detail.no'))}</dd>`;
    } else if (sel.type === 'airports') {
      sourceIds = ['ourairports'];
      sub = t('air.' + it.type);
      rows = `
        <dt>${t('detail.iata')}</dt><dd>${esc(it.iata || '—')}</dd>
        <dt>${t('detail.code')} (ICAO)</dt><dd>${esc(it.icao || '—')}</dd>
        <dt>${t('detail.scheduled')}</dt><dd>${esc(it.scheduled ? t('detail.yes') : t('detail.no'))}</dd>`;
    } else if (sel.type === 'ports') {
      sourceIds = ['unlocode'];
      sub = 'UN/LOCODE';
      rows = `
        <dt>${t('detail.locode')}</dt><dd>${esc(it.locode)}</dd>
        <dt>${t('detail.iata')}</dt><dd>${esc(it.iata || '—')}</dd>
        <dt>${t('detail.type')}</dt><dd>${esc(it.function)}</dd>`;
      if (it.codeApprox) rows += `<dt></dt><dd class="area-warn" style="margin:0">${t('detail.approx')}</dd>`;
    } else if (sel.type === 'power') {
      sourceIds = ['gppd'];
      sub = it.fuel;
      rows = `
        <dt>${t('detail.mw')}</dt><dd>${I.num(it.mw, 1)} ${t('unit.mw')}</dd>
        <dt>${t('detail.fuel')}</dt><dd>${esc(it.fuel)}</dd>
        <dt>${t('detail.year')}</dt><dd>${esc(it.year || '—')}</dd>
        <dt>${t('detail.owner')}</dt><dd>${esc(it.owner || '—')}</dd>`;
    } else if (sel.type === 'sites') {
      sourceIds = ['pleiades'];
      sub = `${t('cat.' + it.category)} · ${it.type}`;
      link = `<a class="detail-link" href="${esc(it.uri)}" target="_blank" rel="noopener">${t('detail.pleiades')} ↗</a>`;
      rows = `
        <dt>${t('detail.category')}</dt><dd>${esc(t('cat.' + it.category))}</dd>
        <dt>${t('detail.type')}</dt><dd>${esc(it.type || '—')}</dd>
        <dt>${t('detail.precision')}</dt><dd>${esc(it.precision || '—')}</dd>`;
    }

    container.innerHTML = `
      <div class="detail-head">
        <h3>${esc(title)}</h3>
      </div>
      <p class="note" style="margin-top:0">${esc(sub || '')}</p>
      <dl class="kv">
        <dt>${t('detail.gov')}</dt><dd>${esc(govName)}</dd>
        ${rows}
      </dl>
      ${it.description ? `<p class="note">${esc(it.description)}</p>` : ''}
      ${link}
      ${sourceChips(sourceIds, sources)}`;
  }

  /* ---------------------------------------------------------------- national */

  function renderNational(select, chart, indicators, currentKey, onChange) {
    if (select.options.length === 0) {
      for (const key of Object.keys(indicators)) {
        const o = document.createElement('option');
        o.value = key;
        o.textContent = I.pick(indicators[key], 'label');
        select.appendChild(o);
      }
      select.onchange = () => onChange(select.value);
    }
    select.value = currentKey;
    const ind = indicators[currentKey];
    if (!ind) { chart.innerHTML = ''; return; }
    const last = ind.series[ind.series.length - 1];
    const first = ind.series[0];
    const growth = first[1] ? ((last[1] - first[1]) / first[1]) * 100 : null;
    const isBig = last[1] > 1e7;
    chart.innerHTML = `
      <div class="ncard" style="margin-bottom:6px">
        <b>${isBig ? I.compact(last[1]) : I.num(last[1], 2)}</b>
        <span>${esc(I.pick(ind, 'label'))} · ${last[0]}</span>
      </div>
      <div id="national-chart"></div>
      <p class="note">${t('national.source')} · ${first[0]}–${last[0]}${growth !== null && Number.isFinite(growth) ? ` · ${I.num(growth, 1)}%` : ''}</p>`;
    C.line(chart.querySelector('#national-chart'), [
      { name: 'v', color: '#4aa3cf', points: ind.series },
    ], {
      height: 128,
      xFormat: (v) => String(Math.round(v)),
      yFormat: (v) => I.compact(v),
    });
  }

  /* ------------------------------------------------------------------- table */

  const COLUMNS = () => [
    { key: 'name', label: t('table.col.name'), get: (g) => I.pick(g, 'name'), text: true },
    { key: 'capital', label: t('table.col.capital'), get: (g) => I.pick(g, 'capital'), text: true },
    { key: 'region', label: t('table.col.region'), get: (g) => I.pick(g, 'region'), text: true },
    { key: 'area', label: t('table.col.area'), get: (g) => g.area_km2 },
    { key: 'areaGeom', label: t('table.col.areaGeom'), get: (g) => g.area_geom_km2 },
    { key: 'pop1996', label: t('table.col.pop1996'), get: (g) => g.pop_1996 },
    { key: 'pop2006', label: t('table.col.pop2006'), get: (g) => g.pop_2006 },
    { key: 'pop2017', label: t('table.col.pop2017'), get: (g) => g.pop_2017 },
    { key: 'pop2023', label: t('table.col.pop2023'), get: (g) => g.pop_2023 },
    { key: 'density', label: t('table.col.density'), get: (g) => g.density_2023 },
    { key: 'growth', label: t('table.col.growth'), get: (g) => g.growth_1723_pct, digits: 1 },
    { key: 'share', label: t('table.col.share'), get: (g) => g.share_2023, digits: 2 },
    { key: 'power', label: t('table.col.power'), get: (g) => g.power_mw, digits: 1 },
    { key: 'sites', label: t('table.col.sites'), get: (g) => g.counts.sites },
    { key: 'airports', label: t('table.col.airports'), get: (g) => g.counts.airports },
    { key: 'cities', label: t('table.col.cities'), get: (g) => g.counts.cities },
  ];

  function renderTable(container, items, totals, sort, onSort) {
    const cols = COLUMNS();
    const rows = [...items].sort((a, b) => {
      const c = cols.find((x) => x.key === sort.key);
      const av = c.get(a), bv = c.get(b);
      const d = c.text ? String(av).localeCompare(String(bv), 'ar') : (av - bv);
      return sort.dir === 'asc' ? d : -d;
    });
    const cell = (c, g) => {
      const v = c.get(g);
      if (c.text) return esc(v);
      return I.num(v, c.digits || 0);
    };
    const sum = (fn) => items.reduce((s, g) => s + fn(g), 0);
    container.innerHTML = `
      <p class="note" style="margin-top:0">${t('table.hint')}</p>
      <table class="dtable">
        <thead><tr>${cols.map((c) =>
          `<th data-key="${c.key}" aria-sort="${sort.key === c.key ? sort.dir : 'none'}">${esc(c.label)}${sort.key === c.key ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead>
        <tbody>${rows.map((g) => `<tr>${cols.map((c) => `<td>${cell(c, g)}</td>`).join('')}</tr>`).join('')}</tbody>
        <tfoot><tr>
          <td>${t('table.total')}</td><td></td><td></td>
          <td>${I.num(totals.area_km2)}</td><td>${I.num(totals.area_geom_km2)}</td>
          <td>${I.num(totals.pop_1996)}</td><td>${I.num(totals.pop_2006)}</td>
          <td>${I.num(totals.pop_2017)}</td><td>${I.num(totals.pop_2023)}</td>
          <td>${I.num(Math.round(totals.pop_2023 / totals.area_km2))}</td>
          <td>${I.num(((totals.pop_2023 - totals.pop_2017) / totals.pop_2017) * 100, 1)}</td>
          <td>100</td>
          <td>${I.num(totals.power_mw, 1)}</td>
          <td>${I.num(sum((g) => g.counts.sites))}</td>
          <td>${I.num(sum((g) => g.counts.airports))}</td>
          <td>${I.num(sum((g) => g.counts.cities))}</td>
        </tr></tfoot>
      </table>`;
    container.querySelectorAll('th').forEach((th) => {
      th.onclick = () => onSort(th.dataset.key);
    });
  }

  /* ----------------------------------------------------------------- sources */

  function renderSources(container, sources) {
    const rows = sources.items.map((s) => `
      <tr>
        <td><b>${esc(I.pick(s, 'name'))}</b><br><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url)}</a></td>
        <td>${esc(s.publisher)}<br><span style="color:var(--faint)">${esc(s.license)}</span></td>
        <td>${esc(s.vintage)}</td>
        <td><span class="badge" data-status="${s.status}">${t('status.' + s.status)}</span></td>
        <td>${esc(I.pick(s, 'used_for'))}</td>
      </tr>`).join('');
    const notes = sources.notes.map((n) => `
      <li data-severity="${n.severity}"><b>${n.severity === 'warn' ? t('status.unverified') : 'info'}</b>${esc(n[I.lang] || n.en)}</li>`).join('');
    container.innerHTML = `
      <p class="note" style="margin-top:0">${t('sources.intro')}</p>
      <p class="note">${t('sources.retrieved')}: <b>${esc(sources.retrieved)}</b></p>
      <table class="src-table">
        <thead><tr>
          <th>${t('sources.name')}</th><th>${t('sources.publisher')}</th>
          <th>${t('sources.vintage')}</th><th>${t('sources.status')}</th><th>${t('sources.usedFor')}</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <h3 style="font-size:13px;margin:20px 0 0;color:var(--gold-soft)">${t('sources.notes')}</h3>
      <ul class="notes">${notes}</ul>`;
  }

  /* ------------------------------------------------------------------ export */

  function download(filename, text, mime) {
    const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function toCSV(header, rows) {
    const q = (v) => {
      const s = v === null || v === undefined ? '' : String(v);
      return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return '\uFEFF' + [header.map(q).join(','), ...rows.map((r) => r.map(q).join(','))].join('\r\n');
  }

  function exportGovernorates(items, lang) {
    const cols = COLUMNS();
    const header = cols.map((c) => c.label);
    const rows = items.map((g) => cols.map((c) => {
      const v = c.get(g);
      return c.text ? v : (c.digits ? Number(v).toFixed(c.digits) : v);
    }));
    download(`egypt-atlas-governorates-${new Date().toISOString().slice(0, 10)}.csv`,
      toCSV(header, rows), 'text/csv;charset=utf-8');
  }

  function exportLayer(name, items, fields) {
    const header = fields.map((f) => f.label);
    const rows = items.map((it) => fields.map((f) => {
      const v = typeof f.get === 'function' ? f.get(it) : it[f.get];
      return v === null || v === undefined ? '' : v;
    }));
    download(`egypt-atlas-${name}-${new Date().toISOString().slice(0, 10)}.csv`,
      toCSV(header, rows), 'text/csv;charset=utf-8');
  }

  let toastTimer = null;
  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  Atlas.ui = {
    escapeHtml: esc,
    applyI18n, buildMetrics, buildTimeline, buildLayers, renderLegend, renderRank, renderDetail,
    renderNational, renderTable, renderSources, download, toCSV,
    exportGovernorates, exportLayer, toast, COLUMNS,
  };
})();
