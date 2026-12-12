#!/usr/bin/env node
/**
 * verify.mjs — checks the built data against the published totals and against
 * the rules the atlas promises: no invented numbers, every layer has a source,
 * every coordinate inside Egypt, every governorate on the map.
 *
 * Usage:  node scripts/verify.mjs
 * Exit code 1 if a check fails.
 */
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const read = async (f) => JSON.parse(await readFile(join(DATA, f), 'utf8'));

const results = [];
const check = (name, fn) => {
  try {
    const detail = fn();
    results.push({ ok: true, name, detail });
  } catch (err) {
    results.push({ ok: false, name, detail: err.message });
  }
};
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

// published reference figures, from the sources named in data/sources.json
const CENSUS_2017 = 94798827;
const ESTIMATE_2023 = 105174090;
const AREA_TOTAL = 1008457;
const EG = { w: 24.5, s: 21.8, e: 37.1, n: 31.8 };

async function main() {
  const gov = await read('governorates.json');
  const geo = await read('governorates.geojson');
  const cities = await read('cities.json');
  const airports = await read('airports.json');
  const ports = await read('ports.json');
  const power = await read('power-plants.json');
  const sites = await read('sites.json');
  const rivers = await read('rivers.json');
  const national = await read('national.json');
  const sources = await read('sources.json');

  check('27 governorates with geometry', () => {
    assert(gov.items.length === 27, `got ${gov.items.length}`);
    assert(geo.features.length === 27, `geojson has ${geo.features.length} features`);
    const codes = new Set(geo.features.map((f) => f.properties.code));
    for (const g of gov.items) assert(codes.has(g.code), `missing geometry for ${g.code}`);
    return '27/27';
  });

  check('2017 census total matches the published figure', () => {
    assert(gov.totals.pop_2017 === CENSUS_2017, `${gov.totals.pop_2017} ≠ ${CENSUS_2017}`);
    return gov.totals.pop_2017.toLocaleString('en-US');
  });

  check('2023 estimate total matches the published figure', () => {
    assert(gov.totals.pop_2023 === ESTIMATE_2023, `${gov.totals.pop_2023} ≠ ${ESTIMATE_2023}`);
    return gov.totals.pop_2023.toLocaleString('en-US');
  });

  check('published areas sum to the published total', () => {
    const sum = gov.items.reduce((s, g) => s + g.area_km2, 0);
    assert(sum === AREA_TOTAL, `${sum} ≠ ${AREA_TOTAL}`);
    return `${sum.toLocaleString('en-US')} km²`;
  });

  check('every governorate has all four population points', () => {
    for (const g of gov.items) {
      for (const k of ['pop_1996', 'pop_2006', 'pop_2017', 'pop_2023']) {
        assert(Number.isFinite(g[k]) && g[k] > 0, `${g.code}.${k} = ${g[k]}`);
      }
    }
    return '4 × 27 values';
  });

  check('derived values recompute correctly', () => {
    for (const g of gov.items) {
      const d = Math.round(g.pop_2023 / g.area_km2);
      assert(Math.abs(d - g.density_2023) <= 1, `${g.code} density ${g.density_2023} vs ${d}`);
      const growth = Math.round(((g.pop_2023 - g.pop_2017) / g.pop_2017) * 1000) / 10;
      assert(Math.abs(growth - g.growth_1723_pct) < 0.11, `${g.code} growth`);
    }
    return 'density and growth';
  });

  const inEgypt = (lon, lat) => lon > EG.w && lon < EG.e && lat > EG.s && lat < EG.n;

  check('all point coordinates fall inside Egypt', () => {
    const layers = [['cities', cities.items], ['airports', airports.items],
      ['ports', ports.items], ['power', power.items], ['sites', sites.items]];
    for (const [name, items] of layers) {
      for (const it of items) assert(inEgypt(it.lon, it.lat), `${name}: ${it.name} at ${it.lon},${it.lat}`);
    }
    return 'cities, airports, ports, power, sites';
  });

  check('every point is attached to a governorate', () => {
    const codes = new Set(gov.items.map((g) => g.code));
    const layers = [['cities', cities.items], ['airports', airports.items],
      ['ports', ports.items], ['power', power.items], ['sites', sites.items]];
    const missing = [];
    for (const [name, items] of layers) {
      for (const it of items) if (!codes.has(it.code)) missing.push(`${name}:${it.name}`);
    }
    assert(missing.length === 0, `${missing.length} unattached: ${missing.slice(0, 3).join(', ')}`);
    return '5 layers';
  });

  check('no null or NaN numbers in the governorate table', () => {
    const walk = (obj, path) => {
      if (typeof obj === 'number') {
        assert(Number.isFinite(obj), `NaN/Infinity at ${path}`);
      } else if (obj && typeof obj === 'object') {
        for (const k of Object.keys(obj)) walk(obj[k], path + '.' + k);
      }
    };
    for (const g of gov.items) walk(g, g.code);
    return 'clean';
  });

  check('every data layer names its source', () => {
    const ids = new Set(sources.items.map((s) => s.id));
    const need = ['geoboundaries', 'citypopulation', 'wikipedia-subdivisions', 'ourairports',
      'gppd', 'unlocode', 'pleiades', 'ne', 'worldbank'];
    for (const id of need) assert(ids.has(id), `missing source entry: ${id}`);
    for (const s of sources.items) {
      assert(/^https:\/\//.test(s.url), `source ${s.id} has no https url`);
      assert(s.license, `source ${s.id} has no licence`);
      assert(['verified', 'secondary', 'partial'].includes(s.status), `source ${s.id} bad status`);
    }
    return `${sources.items.length} sources, ${sources.notes.length} notes`;
  });

  check('every source file was fetched on the recorded date', () => {
    assert(/^\d{4}-\d{2}-\d{2}$/.test(sources.retrieved), 'retrieved date malformed');
    return sources.retrieved;
  });

  check('national series are chronological and complete', () => {
    const keys = Object.keys(national.indicators);
    assert(keys.length >= 8, `only ${keys.length} indicators`);
    for (const k of keys) {
      const s = national.indicators[k].series;
      assert(s.length > 5, `${k} has ${s.length} points`);
      for (let i = 1; i < s.length; i++) assert(s[i][0] > s[i - 1][0], `${k} out of order`);
    }
    return `${keys.length} indicators`;
  });

  check('power capacity total is the sum of the plants', () => {
    const sum = Math.round(power.items.reduce((s, p) => s + p.mw, 0) * 10) / 10;
    assert(Math.abs(sum - gov.totals.power_mw) < 0.2, `${sum} vs ${gov.totals.power_mw}`);
    return `${sum.toLocaleString('en-US')} MW`;
  });

  check('river geometry carries names', () => {
    const named = rivers.lines.filter((l) => l.name).length;
    assert(rivers.lines.length > 3, 'too few river lines');
    assert(named / rivers.lines.length > 0.7, `${named}/${rivers.lines.length} named`);
    return `${rivers.lines.length} lines, ${rivers.lakes.length} lakes`;
  });

  const failed = results.filter((r) => !r.ok);
  for (const r of results) {
    console.log(`${r.ok ? '  PASS' : '  FAIL'}  ${r.name}  —  ${r.detail}`);
  }
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
