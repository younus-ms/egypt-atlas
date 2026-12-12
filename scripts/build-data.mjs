#!/usr/bin/env node
/**
 * build-data.mjs — turns the raw public datasets in data/raw/ into the JSON the
 * atlas reads at runtime, and writes data/sources.json (provenance for every
 * layer, plus the list of known data gaps).
 *
 * Usage:  node scripts/build-data.mjs
 *
 * Nothing here invents a figure. Every number either comes straight out of a
 * raw file or is arithmetic on raw numbers (sums, densities, growth rates),
 * and the arithmetic is labelled as derived in the UI.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = join(ROOT, 'data', 'raw');
const OUT = join(ROOT, 'data');
const RETRIEVED = process.env.ATLAS_RETRIEVED || '2026-12-12';

const EG = { w: 24.5, s: 21.8, e: 37.1, n: 31.8 };
const R_EARTH = 6371.0088;

/* ------------------------------------------------------------------ utils */

function parseCSV(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const rows = [];
  let row = [], field = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c === '\r') { /* skip */ }
    else field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  const head = rows.shift().map((h) => h.trim());
  return rows.filter((r) => r.length > 1).map((r) => {
    const o = {};
    head.forEach((h, i) => { o[h] = (r[i] ?? '').trim(); });
    return o;
  });
}

const round = (v, d = 5) => Math.round(v * 10 ** d) / 10 ** d;

function ringAreaKm2(ring) {
  let total = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [lon1, lat1] = ring[i];
    const [lon2, lat2] = ring[i + 1];
    total += ((lon2 - lon1) * Math.PI) / 180 *
      (2 + Math.sin((lat1 * Math.PI) / 180) + Math.sin((lat2 * Math.PI) / 180));
  }
  return Math.abs((total * R_EARTH * R_EARTH) / 2);
}

function geomAreaKm2(geom) {
  const polys = geom.type === 'MultiPolygon' ? geom.coordinates : [geom.coordinates];
  let a = 0;
  for (const poly of polys) {
    a += ringAreaKm2(poly[0]);
    for (let i = 1; i < poly.length; i++) a -= ringAreaKm2(poly[i]);
  }
  return a;
}

function geomBBox(geom) {
  const polys = geom.type === 'MultiPolygon' ? geom.coordinates : [geom.coordinates];
  let w = 180, s = 90, e = -180, n = -90;
  for (const poly of polys) for (const ring of poly) for (const [lon, lat] of ring) {
    if (lon < w) w = lon; if (lon > e) e = lon;
    if (lat < s) s = lat; if (lat > n) n = lat;
  }
  return [w, s, e, n];
}

function ringCentroid(ring) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i], [x2, y2] = ring[i + 1];
    const f = x1 * y2 - x2 * y1;
    a += f; cx += (x1 + x2) * f; cy += (y1 + y2) * f;
  }
  if (Math.abs(a) < 1e-12) return null;
  a *= 0.5;
  return [cx / (6 * a), cy / (6 * a)];
}

function geomCentroid(geom) {
  const polys = geom.type === 'MultiPolygon' ? geom.coordinates : [geom.coordinates];
  let best = null, bestArea = -1;
  for (const poly of polys) {
    const c = ringCentroid(poly[0]);
    const a = ringAreaKm2(poly[0]);
    if (c && a > bestArea) { best = c; bestArea = a; }
  }
  if (best) return [round(best[0], 4), round(best[1], 4)];
  const [w, s, e, n] = geomBBox(geom);
  return [round((w + e) / 2, 4), round((s + n) / 2, 4)];
}

function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function pointInGeometry(pt, geom) {
  const polys = geom.type === 'MultiPolygon' ? geom.coordinates : [geom.coordinates];
  for (const poly of polys) {
    if (!pointInRing(pt, poly[0])) continue;
    let inHole = false;
    for (let i = 1; i < poly.length; i++) if (pointInRing(pt, poly[i])) inHole = true;
    if (!inHole) return true;
  }
  return false;
}

/* ------------------------------------------------------------- boundaries */

async function buildBoundaries() {
  const gj = JSON.parse(await readFile(join(RAW, 'geoboundaries-EGY-ADM1.geojson'), 'utf8'));
  const byCode = new Map();
  const features = [];
  for (const f of gj.features) {
    const code = f.properties.shapeISO;
    const geom = f.geometry;
    // round coordinates to 5 decimals (~1 m) so the payload stays small
    const rounded = {
      type: geom.type,
      coordinates: geom.type === 'MultiPolygon'
        ? geom.coordinates.map((p) => p.map((r) => r.map(([x, y]) => [round(x, 5), round(y, 5)])))
        : geom.coordinates.map((r) => r.map(([x, y]) => [round(x, 5), round(y, 5)])),
    };
    const rec = {
      code,
      srcName: f.properties.shapeName,
      areaGeom: Math.round(geomAreaKm2(geom)),
      bbox: geomBBox(geom),
      centroid: geomCentroid(geom),
    };
    byCode.set(code, rec);
    features.push({
      type: 'Feature',
      properties: { code, name: f.properties.shapeName },
      geometry: rounded,
    });
  }
  return { byCode, geojson: { type: 'FeatureCollection', features } };
}

/* ---------------------------------------------------------- governorates */

function buildGovernorates(csvText, boundaries, points) {
  const rows = parseCSV(csvText);
  const items = rows.map((r) => {
    const b = boundaries.byCode.get(r.code);
    if (!b) throw new Error(`no boundary for ${r.code}`);
    const area = Number(r.area_km2);
    const pop1996 = Number(r.pop_1996);
    const pop2006 = Number(r.pop_2006);
    const pop2017 = Number(r.pop_2017);
    const pop2023 = Number(r.pop_2023);
    const counts = { cities: 0, airports: 0, ports: 0, sites: 0 };
    for (const p of points.cities) if (p.code === r.code) counts.cities++;
    for (const p of points.airports) if (p.code === r.code) counts.airports++;
    for (const p of points.ports) if (p.code === r.code) counts.ports++;
    for (const p of points.sites) if (p.code === r.code) counts.sites++;
    const power = points.power.filter((p) => p.code === r.code);
    return {
      code: r.code,
      name_en: r.name_en, name_ar: r.name_ar,
      capital_en: r.capital_en, capital_ar: r.capital_ar,
      region_en: r.region_en, region_ar: r.region_ar,
      area_km2: area,
      area_geom_km2: b.areaGeom,
      area_delta_pct: Math.round(((b.areaGeom - area) / area) * 1000) / 10,
      pop_1996: pop1996, pop_2006: pop2006, pop_2017: pop2017, pop_2023: pop2023,
      density_2023: Math.round(pop2023 / area),
      growth_1723_pct: Math.round(((pop2023 - pop2017) / pop2017) * 1000) / 10,
      growth_9623_pct: Math.round(((pop2023 - pop1996) / pop1996) * 1000) / 10,
      power_mw: Math.round(power.reduce((s, p) => s + p.mw, 0) * 10) / 10,
      counts,
      centroid: b.centroid,
      bbox: b.bbox.map((v) => round(v, 3)),
    };
  });
  const totals = {
    pop_1996: items.reduce((s, i) => s + i.pop_1996, 0),
    pop_2006: items.reduce((s, i) => s + i.pop_2006, 0),
    pop_2017: items.reduce((s, i) => s + i.pop_2017, 0),
    pop_2023: items.reduce((s, i) => s + i.pop_2023, 0),
    area_km2: items.reduce((s, i) => s + i.area_km2, 0),
    area_geom_km2: items.reduce((s, i) => s + i.area_geom_km2, 0),
    power_mw: Math.round(items.reduce((s, i) => s + i.power_mw, 0) * 10) / 10,
  };
  items.forEach((i) => { i.share_2023 = Math.round((i.pop_2023 / totals.pop_2023) * 10000) / 100; });
  items.sort((a, b) => a.code.localeCompare(b.code));
  return { items, totals };
}

/* --------------------------------------------------------------- layers */

function assign(pts, byCode, geoms) {
  let assigned = 0;
  for (const p of pts) {
    p.code = null;
    p.codeApprox = false;
    for (const [code, geom] of geoms) {
      const [w, s, e, n] = byCode.get(code).bbox;
      if (p.lon < w || p.lon > e || p.lat < s || p.lat > n) continue;
      if (pointInGeometry([p.lon, p.lat], geom)) { p.code = code; assigned++; break; }
    }
    if (!p.code) {
      // offshore terminals, dry ports and coastal sites can fall just outside the
      // land polygons; attach them to the nearest governorate centre and say so.
      let best = null, bestD = Infinity;
      for (const [code, rec] of byCode) {
        const [clon, clat] = rec.centroid;
        const d = ((clon - p.lon) * Math.cos((p.lat * Math.PI) / 180)) ** 2 + (clat - p.lat) ** 2;
        if (d < bestD) { bestD = d; best = code; }
      }
      if (best && Math.sqrt(bestD) < 1.2) { p.code = best; p.codeApprox = true; assigned++; }
    }
  }
  return assigned;
}

function buildCities(ne) {
  return ne.features
    .filter((f) => f.properties.ADM0_A3 === 'EGY' || f.properties.SOV_A3 === 'EGY')
    .map((f) => {
      const p = f.properties;
      const [lon, lat] = f.geometry.coordinates;
      return {
        name: p.NAME, name_ar: p.NAME_AR || p.NAME,
        lon: round(lon, 4), lat: round(lat, 4),
        pop: p.POP_MAX || null,
        adm1: p.ADM1NAME || '',
        rank: p.SCALERANK ?? null,
        capital: p.ADM0CAP === 1,
      };
    })
    .filter((c) => c.lon > EG.w && c.lon < EG.e && c.lat > EG.s && c.lat < EG.n)
    .sort((a, b) => (b.pop || 0) - (a.pop || 0));
}

function buildAirports(csv) {
  const KEEP = new Set(['large_airport', 'medium_airport', 'small_airport']);
  return parseCSV(csv)
    .filter((r) => r.iso_country === 'EG' && KEEP.has(r.type))
    .filter((r) => r.scheduled_service === 'yes' || r.iata_code || r.type !== 'small_airport')
    .map((r) => ({
      name: r.name,
      iata: r.iata_code || '',
      icao: r.icao_code || r.gps_code || '',
      type: r.type.replace('_airport', ''),
      lon: round(Number(r.longitude_deg), 4),
      lat: round(Number(r.latitude_deg), 4),
      scheduled: r.scheduled_service === 'yes',
      municipality: r.municipality || '',
    }))
    .filter((a) => Number.isFinite(a.lon) && Number.isFinite(a.lat))
    .sort((a, b) => (b.scheduled - a.scheduled) || a.name.localeCompare(b.name));
}

function parseLocodeCoord(s) {
  // "2952N 03228E"
  const m = /^(\d{2})(\d{2})([NS])\s+(\d{3})(\d{2})([EW])$/.exec(s.trim());
  if (!m) return null;
  const lat = Number(m[1]) + Number(m[2]) / 60;
  const lon = Number(m[4]) + Number(m[5]) / 60;
  return [m[3] === 'N' ? lat : -lat, m[6] === 'E' ? lon : -lon];
}

function buildPorts(csv) {
  const rows = parseCSV(csv).filter((r) => r.Country === 'EG' && (r.Function || '').startsWith('1'));
  const mapped = [], unmapped = [];
  for (const r of rows) {
    const c = parseLocodeCoord(r.Coordinates || '');
    const rec = {
      name: r.Name, locode: `EG${r.Location}`, function: r.Function,
      iata: r.IATA || '', status: r.Status || '', remarks: r.Remarks || '',
    };
    if (!c) { rec.reason = 'no coordinates in UN/LOCODE'; unmapped.push(rec); continue; }
    rec.lat = round(c[0], 4); rec.lon = round(c[1], 4);
    // a few LOCODE coordinates land in the sea or outside the country; keep the
    // entry in the list but do not pretend it can be placed on the map.
    if (rec.lon <= EG.w || rec.lon >= EG.e || rec.lat <= EG.s || rec.lat >= EG.n) {
      rec.reason = 'coordinate falls outside Egypt';
      unmapped.push(rec);
      continue;
    }
    mapped.push(rec);
  }
  return { mapped, unmapped, total: rows.length };
}

function buildPower(csv) {
  const rows = parseCSV(csv).filter((r) => r.country === 'EGY');
  const out = rows.map((r) => ({
    name: r.name,
    mw: Math.round(Number(r.capacity_mw) * 10) / 10,
    fuel: r.primary_fuel,
    lon: round(Number(r.longitude), 4),
    lat: round(Number(r.latitude), 4),
    year: r.commissioning_year || '',
    capYear: r.year_of_capacity_data || '',
    owner: r.owner || '',
    gppd: r.gppd_idnr,
  })).filter((p) => Number.isFinite(p.lon) && Number.isFinite(p.lat));
  const byFuel = {};
  for (const p of out) byFuel[p.fuel] = Math.round(((byFuel[p.fuel] || 0) + p.mw) * 10) / 10;
  return { plants: out.sort((a, b) => b.mw - a.mw), byFuel };
}

const SITE_CATEGORY_RULES = [
  ['funerary', /tomb|necropolis|cemetery|pyramid|mastaba|catacomb|hypogeum|burial|sarcophagus|coffin/i],
  ['religious', /temple|sanctuary|church|monastery|mosque|shrine|chapel|basilica|synagogue|altar/i],
  ['military', /fort|castrum|castell|citadel|camp|barracks|legionary|wall|gate|tower|rampart|siege/i],
  ['civic', /theat|amphitheat|bath|aqueduct|bridge|circus|stadium|forum|palace|house|villa|building|monument|arch|obelisk|quarry|mine|dam|reservoir|well|cistern|lighthouse|hippodrome|odeon|nymphaeum|mausoleum|tomb/i],
  ['settlement', /settle|town|city|village|hamlet|port|harbour|harbor|anchorage|station|farm|estate|oasis|island|capital/i],
];

function siteCategory(type) {
  const t = (type || '').toLowerCase();
  if (!t) return 'other';
  for (const [cat, re] of SITE_CATEGORY_RULES) if (re.test(t)) return cat;
  return 'other';
}

function buildSites(csv, typesCsv, byCode, geoms) {
  const typeMap = new Map();
  for (const r of parseCSV(typesCsv)) {
    if (!typeMap.has(r.place_id)) typeMap.set(r.place_id, []);
    typeMap.get(r.place_id).push(r.place_type);
  }
  const ADMIN_TYPES = new Set(['province', 'region', 'district', 'nome', 'unknown']);
  let skippedAdmin = 0;
  const rows = parseCSV(csv).filter((r) => {
    const lat = Number(r.representative_latitude), lon = Number(r.representative_longitude);
    return Number.isFinite(lat) && Number.isFinite(lon) &&
      lon > EG.w && lon < EG.e && lat > EG.s && lat < EG.n;
  });
  const sites = [];
  for (const r of rows) {
    const lon = round(Number(r.representative_longitude), 4);
    const lat = round(Number(r.representative_latitude), 4);
    let code = null;
    for (const [c, geom] of geoms) {
      const [w, s, e, n] = byCode.get(c).bbox;
      if (lon < w || lon > e || lat < s || lat > n) continue;
      if (pointInGeometry([lon, lat], geom)) { code = c; break; }
    }
    if (!code) continue; // outside Egypt's governorate polygons
    const types = typeMap.get(r.id) || [];
    const primary = types.find((t) => !ADMIN_TYPES.has(t)) || types[0] || '';
    if (ADMIN_TYPES.has(primary)) { skippedAdmin++; continue; }
    sites.push({
      name: r.title, lon, lat, code,
      uri: r.uri,
      type: primary,
      category: siteCategory(primary),
      precision: r.location_precision || '',
      description: (r.description || '').slice(0, 240),
    });
  }
  return { sites, skippedAdmin };
}

function insideEgypt(lon, lat, byCode, geoms) {
  for (const [code, geom] of geoms) {
    const [w, s, e, n] = byCode.get(code).bbox;
    if (lon < w || lon > e || lat < s || lat > n) continue;
    if (pointInGeometry([lon, lat], geom)) return true;
  }
  return false;
}

function clipLines(geojson, byCode, geoms) {
  const out = [];
  for (const f of geojson.features) {
    const name = f.properties.name || f.properties.NAME || '';
    const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const line of lines) {
      let run = [];
      const flush = () => { if (run.length > 1) out.push({ name, coords: run }); run = []; };
      for (const [lon, lat] of line) {
        if (insideEgypt(lon, lat, byCode, geoms)) run.push([round(lon, 4), round(lat, 4)]);
        else flush();
      }
      flush();
    }
  }
  return out;
}

function clipPolys(geojson, byCode, geoms) {
  const out = [];
  for (const f of geojson.features) {
    const name = f.properties.name || '';
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const poly of polys) {
      const ring = poly[0];
      const inside = ring.filter(([lon, lat]) => insideEgypt(lon, lat, byCode, geoms));
      if (inside.length > 4) out.push({ name, ring: ring.map(([x, y]) => [round(x, 4), round(y, 4)]) });
    }
  }
  return out;
}

async function buildNational() {
  const INDICATORS = [
    ['SP.POP.TOTL', 'population', 'عدد السكان', 'Population'],
    ['NY.GDP.MKTP.CD', 'gdp_current_usd', 'الناتج المحلي الإجمالي (دولار جاري)', 'GDP, current US$'],
    ['NY.GDP.PCAP.CD', 'gdp_per_capita_usd', 'الناتج المحلي للفرد (دولار)', 'GDP per capita, US$'],
    ['SP.URB.TOTL.IN.ZS', 'urban_population_pct', 'سكان الحضر (% من الإجمالي)', 'Urban population (% of total)'],
    ['SP.RUR.TOTL.ZS', 'rural_population_pct', 'سكان الريف (% من الإجمالي)', 'Rural population (% of total)'],
    ['EG.ELC.ACCS.ZS', 'electricity_access_pct', 'الحصول على الكهرباء (% من السكان)', 'Access to electricity (% of population)'],
    ['SP.POP.GROW', 'population_growth_pct', 'معدل نمو السكان (سنوي %)', 'Population growth (annual %)'],
    ['SL.UEM.TOTL.ZS', 'unemployment_pct', 'البطالة (% من قوة العمل)', 'Unemployment (% of labour force)'],
    ['SP.DYN.LE00.IN', 'life_expectancy_years', 'متوقع الحياة عند الميلاد (سنة)', 'Life expectancy at birth (years)'],
    ['AG.LND.ARBL.ZS', 'arable_land_pct', 'الأراضي الصالحة للزراعة (% من المساحة)', 'Arable land (% of land area)'],
  ];
  const out = {};
  for (const [code, key, ar, en] of INDICATORS) {
    let raw;
    try { raw = JSON.parse(await readFile(join(RAW, `worldbank-${code}.json`), 'utf8')); }
    catch { continue; }
    if (!Array.isArray(raw) || !Array.isArray(raw[1])) continue;
    const series = raw[1]
      .filter((r) => r.value !== null)
      .map((r) => [Number(r.date), Math.round(r.value * 100) / 100])
      .sort((a, b) => a[0] - b[0]);
    if (!series.length) continue;
    out[key] = { code, label_ar: ar, label_en: en, series };
  }
  return out;
}

/* ------------------------------------------------------------------ main */

async function main() {
  console.log('reading raw sources …');
  const { byCode, geojson } = await buildBoundaries();
  const geoms = geojson.features.map((f) => [f.properties.code, f.geometry]);

  const cities = buildCities(JSON.parse(await readFile(join(RAW, 'ne_10m_populated_places.geojson'), 'utf8')));
  const airports = buildAirports(await readFile(join(RAW, 'ourairports-airports.csv'), 'utf8'));
  const { mapped: ports, unmapped: portsUnmapped, total: portsTotal } = buildPorts(await readFile(join(RAW, 'unlocode-code-list.csv'), 'utf8'));
  const { plants: power, byFuel } = buildPower(await readFile(join(RAW, 'global-power-plant-database.csv'), 'utf8'));
  const { sites, skippedAdmin } = buildSites(
    await readFile(join(RAW, 'pleiades-places.csv'), 'utf8'),
    await readFile(join(RAW, 'pleiades-places-place-types.csv'), 'utf8'),
    byCode, geoms);
  const rivers = clipLines(JSON.parse(await readFile(join(RAW, 'ne_10m_rivers.geojson'), 'utf8')), byCode, geoms);
  let lakes = [];
  try { lakes = clipPolys(JSON.parse(await readFile(join(RAW, 'ne_10m_lakes.geojson'), 'utf8')), byCode, geoms); } catch { /* optional */ }
  const national = await buildNational();

  const nCities = assign(cities, byCode, geoms);
  const nAir = assign(airports, byCode, geoms);
  const nPorts = assign(ports, byCode, geoms);
  const nPower = assign(power, byCode, geoms);

  const gov = buildGovernorates(await readFile(join(OUT, 'manual', 'governorates.csv'), 'utf8'), { byCode }, { cities, airports, ports, power, sites });

  const sources = {
    retrieved: RETRIEVED,
    built_at: new Date().toISOString().slice(0, 10),
    items: [
      {
        id: 'geoboundaries', layer: 'boundaries',
        name_en: 'geoBoundaries — Egypt ADM1 (governorate boundaries)',
        name_ar: 'geoBoundaries — حدود المحافظات (تقسيم إداري أول)',
        url: 'https://www.geoboundaries.org/api/current/gbOpen/EGY/ADM1/',
        license: 'ODbL 1.0 (source: OpenStreetMap, Wambacher)',
        publisher: 'William & Mary geoBoundaries',
        vintage: 'boundary year 2017, build 2026-11-02',
        status: 'verified',
        used_for_en: 'Map polygons, polygon areas, point-to-governorate assignment',
        used_for_ar: 'رسم حدود المحافظات، حساب المساحة من الشكل، نسب النقاط للمحافظات',
      },
      {
        id: 'citypopulation', layer: 'population',
        name_en: 'City Population — Egypt: Administrative Division (compiles CAPMAS)',
        name_ar: 'City Population — تقسيم مصر الإداري (تجميع لأرقام الجهاز المركزي للتعبئة العامة والإحصاء)',
        url: 'https://www.citypopulation.de/en/egypt/admin/',
        license: 'Secondary compilation; figures © CAPMAS',
        publisher: 'City Population (Thomas Brinkhoff)',
        vintage: 'censuses 1996-11-19, 2006-11-11, 2017-03-28; estimate 2023-07-01',
        status: 'secondary',
        used_for_en: 'Governorate population: 1996, 2006 and 2017 censuses, 1 July 2023 estimate',
        used_for_ar: 'سكان المحافظات: تعداد 1996 و2006 و2017، وتقدير 1 يوليو 2023',
      },
      {
        id: 'wikipedia-subdivisions', layer: 'population',
        name_en: 'Wikipedia — Subdivisions of Egypt (areas cite CAPMAS Egypt in Figures)',
        name_ar: 'ويكيبيديا — تقسيمات مصر (المساحات منقولة عن «مصر في أرقام» — الجهاز المركزي)',
        url: 'https://en.wikipedia.org/wiki/Subdivisions_of_Egypt',
        license: 'CC BY-SA 4.0',
        publisher: 'Wikipedia contributors',
        vintage: 'retrieved 2026-12-12',
        status: 'secondary',
        used_for_en: 'Published governorate areas, capital cities, economic regions',
        used_for_ar: 'المساحات المنشورة للمحافظات، وعواصم المحافظات، والأقاليم الاقتصادية',
      },
      {
        id: 'ourairports', layer: 'airports',
        name_en: 'OurAirports — airport data',
        name_ar: 'OurAirports — بيانات المطارات',
        url: 'https://ourairports.com/data/',
        license: 'Public domain',
        publisher: 'OurAirports',
        vintage: 'current snapshot (retrieved 2026-12-12)',
        status: 'verified',
        used_for_en: 'Airport locations, type, IATA/ICAO codes, scheduled service flag',
        used_for_ar: 'مواقع المطارات وأنواعها وأكوادها وهل بها رحلات منتظمة',
      },
      {
        id: 'gppd', layer: 'power',
        name_en: 'WRI Global Power Plant Database v1.3',
        name_ar: 'قاعدة بيانات محطات الكهرباء العالمية — معهد الموارد العالمية (WRI)',
        url: 'https://github.com/wri/global-power-plant-database',
        license: 'CC BY 4.0',
        publisher: 'World Resources Institute',
        vintage: 'capacity data years vary by plant (mostly 2013–2021)',
        status: 'partial',
        used_for_en: 'Power plant locations, capacity (MW) and primary fuel',
        used_for_ar: 'مواقع محطات الكهرباء وقدرتها (ميجاوات) ونوع الوقود الأساسي',
      },
      {
        id: 'unlocode', layer: 'ports',
        name_en: 'UN/LOCODE — United Nations Code for Trade and Transport Locations',
        name_ar: 'UN/LOCODE — دليل الأمم المتحدة لرموز مواقع التجارة والنقل',
        url: 'https://unece.org/trade/cefact/unlocode-code-list-country-and-territory',
        license: 'UNECE open data',
        publisher: 'UNECE',
        vintage: 'code list 2024-2 (mirror: github.com/datasets/un-locode)',
        status: 'verified',
        used_for_en: 'Egyptian port entries (function code 1 = port) with coordinates',
        used_for_ar: 'مدخلات الموانئ المصرية (رمز الوظيفة 1 = ميناء) التي لها إحداثيات',
      },
      {
        id: 'pleiades', layer: 'sites',
        name_en: 'Pleiades — gazetteer of ancient places',
        name_ar: 'Pleiades — معجم المواقع القديمة',
        url: 'https://pleiades.stoa.org/',
        license: 'CC BY 3.0',
        publisher: 'Institute for the Study of the Ancient World (NYU)',
        vintage: 'dataset snapshot retrieved 2026-12-12',
        status: 'partial',
        used_for_en: 'Ancient place names and locations inside Egypt',
        used_for_ar: 'أسماء ومواقع قديمة داخل مصر',
      },
      {
        id: 'ne', layer: 'rivers',
        name_en: 'Natural Earth 1:10m — rivers, lakes, populated places',
        name_ar: 'Natural Earth مقياس 1:10 مليون — الأنهار والبحيرات والمدن',
        url: 'https://www.naturalearthdata.com/',
        license: 'Public domain',
        publisher: 'Natural Earth',
        vintage: 'v5.x 10m cultural/physical vectors',
        status: 'verified',
        used_for_en: 'Nile and other river lines, lake outlines, city points and populations',
        used_for_ar: 'خطوط النيل والأنهار والبحيرات ونقاط المدن وتعدادها',
      },
      {
        id: 'worldbank', layer: 'national',
        name_en: 'World Bank Open Data — Egypt indicators',
        name_ar: 'البنك الدولي — بيانات مفتوحة: مؤشرات مصر',
        url: 'https://data.worldbank.org/country/EGY',
        license: 'CC BY 4.0',
        publisher: 'World Bank',
        vintage: 'annual series 1990–2024, retrieved 2026-12-12',
        status: 'verified',
        used_for_en: 'National time series: population, GDP, GDP per capita, urbanisation, electricity access, unemployment, life expectancy, arable land',
        used_for_ar: 'سلاسل زمنية قومية: السكان، الناتج المحلي، نصيب الفرد، التحضر، الكهرباء، البطالة، متوقع الحياة، الأراضي الزراعية',
      },
    ],
    notes: [
      {
        id: 'area-mismatch', severity: 'warn',
        en: 'Two areas exist for every governorate: the published CAPMAS figure (used for density) and the area measured from the OSM 2017 boundary polygon (used by the map). They disagree by more than 15% for Luxor, Giza, Asyut, Monufia and Dakahlia, because governorate boundaries were redrawn after the CAPMAS figures were published. Both numbers are shown in the detail panel.',
        ar: 'لكل محافظة مساحتان: المساحة المنشورة عن الجهاز المركزي (وهي المستخدمة في حساب الكثافة)، والمساحة المقيسة من مضلّع الحدود (OSM 2017) التي يرسمها التطبيق. الفرق بينهما يتجاوز 15% في الأقصر والجيزة وأسيوط والمنوفية والدقهلية، لأن الحدود الإدارية تغيّرت بعد نشر أرقام الجهاز المركزي. الرقمان معروضان في لوحة التفاصيل.',
      },
      {
        id: 'estimate-2023', severity: 'info',
        en: 'The 2023 figure is an estimate for 1 July 2023, not a census. Only 1996, 2006 and 2017 are census counts.',
        ar: 'رقم 2023 تقديري في 1 يوليو 2023 وليس تعدادًا. التعدادات الحقيقية هي 1996 و2006 و2017 فقط.',
      },
      {
        id: 'south-sinai', severity: 'warn',
        en: 'South Sinai shows fewer residents in the 2017 census (102,018) than in 2006 (150,088). This is in the published data and most likely reflects a change in how residents were counted, not a real population collapse.',
        ar: 'سكان جنوب سيناء في تعداد 2017 (102,018) أقل من تعداد 2006 (150,088). هذا موجود في البيانات المنشورة، والأرجح أنه تغيّر في طريقة الحصر وليس انخفاضًا حقيقيًا في السكان.',
      },
      {
        id: 'power-coverage', severity: 'warn',
        en: 'The WRI power database covers 62 Egyptian plants totalling about 34 GW and its capacity years are mixed. Egypt\'s actual installed capacity is higher, so use these numbers for comparison between governorates, not as a national total.',
        ar: 'قاعدة بيانات WRI تغطي 62 محطة في مصر بإجمالي نحو 34 جيجاوات، وسنوات بيانات القدرة متفاوتة. القدرة المركّبة الفعلية في مصر أعلى من ذلك، لذا استخدم الأرقام للمقارنة بين المحافظات لا كإجمالي قومي.',
      },
      {
        id: 'gdp-gap', severity: 'warn',
        en: 'There is no openly published governorate-level GDP, industrial output or electricity-consumption series that this build could verify. Those layers are therefore absent rather than estimated. GDP appears only as a national World Bank series.',
        ar: 'لا توجد سلسلة منشورة ومتاحة للتحقق من الناتج المحلي أو الإنتاج الصناعي أو استهلاك الكهرباء على مستوى المحافظة. لذلك هذه الطبقات غائبة بدلًا من تقديرها. الناتج المحلي يظهر فقط كسلسلة قومية من البنك الدولي.',
      },
      {
        id: 'ports-coverage', severity: 'info',
        en: 'UN/LOCODE lists 41 Egyptian locations with port function. 25 carry a usable coordinate and are mapped here. The other 16 are named in the port list but not placed on the map: most have no coordinate in the source, and one (Atakka Dry Port) has a coordinate that falls in the Mediterranean.',
        ar: 'دليل UN/LOCODE يضم 41 موقعًا مصريًا بوظيفة ميناء، منها 25 لها إحداثيات صالحة وهي المرسومة هنا. الـ16 الباقية مذكورة في قائمة الموانئ لكنها غير موضوعة على الخريطة: معظمها بلا إحداثيات في المصدر، وواحد منها (الميناء الجاف في العتاقة) إحداثياته تقع في البحر المتوسط.',
      },
      {
        id: 'airports-filter', severity: 'info',
        en: 'OurAirports lists 144 Egyptian entries including 62 heliports, 10 closed fields and military air bases. This build keeps large, medium and small airports and marks scheduled civil service separately.',
        ar: 'قاعدة OurAirports تضم 144 مدخلًا مصريًا منها 62 مهبط طائرات مروحية و10 مطارات مغلقة وقواعد جوية عسكرية. هذا الإصدار يحتفظ بالمطارات الكبيرة والمتوسطة والصغيرة ويميّز الرحلات المدنية المنتظمة.',
      },
      {
        id: 'pleiades-scope', severity: 'warn',
        en: 'Pleiades is a gazetteer of the ancient Greek and Roman world. It is not a complete inventory of Egyptian antiquities, and its dates are the dates of the ancient site, not of any modern monument on the same spot.',
        ar: 'Pleiades معجم للعالم اليوناني والروماني القديم، وليس حصرًا كاملًا للآثار المصرية. تواريخه تخص الموقع القديم وليست تواريخ أي أثر حديث في المكان نفسه.',
      },
      {
        id: 'wb-vs-capmas', severity: 'info',
        en: 'World Bank population (about 116.5 million for 2024) and the CAPMAS-based governorate total (105.2 million for mid-2023) use different definitions and reference dates. Do not add one to the other.',
        ar: 'عدد سكان البنك الدولي (نحو 116.5 مليون لعام 2024) وإجمالي المحافظات المبني على أرقام الجهاز المركزي (105.2 مليون في منتصف 2023) يستخدمان تعريفين وتاريخين مختلفين. لا تجمعهما.',
      },
    ],
  };

  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, 'governorates.geojson'), JSON.stringify(geojson));
  await writeFile(join(OUT, 'governorates.json'), JSON.stringify({ retrieved: RETRIEVED, ...gov }, null, 0));
  await writeFile(join(OUT, 'cities.json'), JSON.stringify({ retrieved: RETRIEVED, items: cities }));
  await writeFile(join(OUT, 'airports.json'), JSON.stringify({ retrieved: RETRIEVED, items: airports }));
  await writeFile(join(OUT, 'ports.json'), JSON.stringify({ retrieved: RETRIEVED, items: ports, unmapped: portsUnmapped, total: portsTotal }));
  await writeFile(join(OUT, 'power-plants.json'), JSON.stringify({ retrieved: RETRIEVED, items: power, byFuel }));
  await writeFile(join(OUT, 'sites.json'), JSON.stringify({ retrieved: RETRIEVED, items: sites }));
  await writeFile(join(OUT, 'rivers.json'), JSON.stringify({ retrieved: RETRIEVED, lines: rivers, lakes }));
  await writeFile(join(OUT, 'national.json'), JSON.stringify({ retrieved: RETRIEVED, indicators: national }));
  await writeFile(join(OUT, 'sources.json'), JSON.stringify(sources, null, 2));

  console.log(`
built:
  governorates      ${gov.items.length}
  population 2017   ${gov.totals.pop_2017.toLocaleString('en-US')}  (published census total 94,798,827)
  population 2023   ${gov.totals.pop_2023.toLocaleString('en-US')}
  area (published)  ${gov.totals.area_km2.toLocaleString('en-US')} km²
  cities            ${cities.length}  (assigned ${nCities})
  airports          ${airports.length}  (assigned ${nAir})
  ports             ${ports.length} of ${portsTotal}  (assigned ${nPorts}, unmapped ${portsUnmapped.length})
  power plants      ${power.length}  (assigned ${nPower}, ${gov.totals.power_mw} MW)
  ancient sites     ${sites.length}  (administrative abstractions skipped: ${skippedAdmin})
  river lines       ${rivers.length}, lakes ${lakes.length}
  national series   ${Object.keys(national).length}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
