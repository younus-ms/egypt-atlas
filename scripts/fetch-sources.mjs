#!/usr/bin/env node
/**
 * fetch-sources.mjs — downloads every raw public dataset the atlas is built from.
 *
 * Usage:  node scripts/fetch-sources.mjs [--force]
 *
 * Files land in data/raw/. Existing files are kept unless --force is passed,
 * so the build can be re-run offline once the data has been fetched once.
 * Nothing in this script invents data: it only copies published files.
 */
import { mkdir, writeFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = join(ROOT, 'data', 'raw');
const FORCE = process.argv.includes('--force');

const WB_INDICATORS = [
  ['SP.POP.TOTL', 'population'],
  ['NY.GDP.MKTP.CD', 'gdp_current_usd'],
  ['NY.GDP.PCAP.CD', 'gdp_per_capita_usd'],
  ['SP.URB.TOTL.IN.ZS', 'urban_population_pct'],
  ['SP.RUR.TOTL.ZS', 'rural_population_pct'],
  ['EG.ELC.ACCS.ZS', 'electricity_access_pct'],
  ['SP.POP.GROW', 'population_growth_pct'],
  ['SL.UEM.TOTL.ZS', 'unemployment_pct'],
  ['SP.DYN.LE00.IN', 'life_expectancy_years'],
  ['AG.LND.ARBL.ZS', 'arable_land_pct'],
];

const SOURCES = [
  {
    id: 'geoboundaries',
    file: 'geoboundaries-EGY-ADM1.geojson',
    url: 'https://www.geoboundaries.org/data/snapshots/1c423398df24ddf6e730b116567d2181c9782778d0459c3f3b76ca2f9f12b6bc/gbOpen/EGY/ADM1/geoBoundaries-EGY-ADM1_simplified.geojson',
    note: '27 governorate boundaries (ADM1), simplified',
  },
  {
    id: 'citypopulation',
    file: 'citypopulation-egypt-admin.html',
    url: 'https://www.citypopulation.de/en/egypt/admin/',
    note: 'CAPMAS census 1996 / 2006 / 2017 and 2023-07-01 estimates, per governorate',
  },
  {
    id: 'wikipedia-subdivisions',
    file: 'wikipedia-subdivisions-of-egypt.wikitext',
    url: 'https://en.wikipedia.org/w/index.php?title=Subdivisions_of_Egypt&action=raw',
    note: 'Published governorate areas (cites CAPMAS Egypt in Figures), capitals, economic regions',
  },
  {
    id: 'ourairports',
    file: 'ourairports-airports.csv',
    url: 'https://davidmegginson.github.io/ourairports-data/airports.csv',
    note: 'Airport locations, types and IATA codes',
  },
  {
    id: 'gppd',
    file: 'global-power-plant-database.csv',
    url: 'https://raw.githubusercontent.com/wri/global-power-plant-database/master/output_database/global_power_plant_database.csv',
    note: 'WRI Global Power Plant Database',
  },
  {
    id: 'unlocode',
    file: 'unlocode-code-list.csv',
    url: 'https://raw.githubusercontent.com/datasets/un-locode/main/data/code-list.csv',
    note: 'UN/LOCODE (UNECE) port locations for Egypt',
  },
  {
    id: 'pleiades',
    file: 'pleiades-places.csv',
    url: 'https://raw.githubusercontent.com/isawnyu/pleiades.datasets/main/data/gis/places.csv',
    note: 'Pleiades ancient places gazetteer',
  },
  {
    id: 'ne-rivers',
    file: 'ne_10m_rivers.geojson',
    url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_rivers_lake_centerlines.geojson',
    note: 'Natural Earth rivers and lake centerlines',
  },
  {
    id: 'ne-lakes',
    file: 'ne_10m_lakes.geojson',
    url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_lakes.geojson',
    note: 'Natural Earth lakes',
  },
  {
    id: 'ne-places',
    file: 'ne_10m_populated_places.geojson',
    url: 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_populated_places.geojson',
    note: 'Natural Earth populated places',
  },
];

for (const [code] of WB_INDICATORS) {
  SOURCES.push({
    id: `worldbank-${code}`,
    file: `worldbank-${code}.json`,
    url: `https://api.worldbank.org/v2/country/EGY/indicator/${code}?format=json&per_page=200&date=1990:2025`,
    note: `World Bank indicator ${code}`,
  });
}

async function exists(p) {
  try { await stat(p); return true; } catch { return false; }
}

async function main() {
  await mkdir(RAW, { recursive: true });
  let ok = 0, skipped = 0, failed = [];

  for (const src of SOURCES) {
    const dest = join(RAW, src.file);
    if (!FORCE && (await exists(dest))) {
      skipped++;
      console.log(`  · kept     ${src.file}`);
      continue;
    }
    process.stdout.write(`  ↓ fetching ${src.id} … `);
    try {
      const res = await fetch(src.url, {
        headers: { 'user-agent': 'egypt-atlas/1.0 (data build)' },
        redirect: 'follow',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 200) throw new Error(`suspiciously small response (${buf.length} bytes)`);
      await writeFile(dest, buf);
      ok++;
      console.log(`${(buf.length / 1024).toFixed(0)} KB`);
    } catch (err) {
      failed.push(`${src.id}: ${err.message}`);
      console.log(`FAILED (${err.message})`);
    }
  }

  console.log(`\nfetched ${ok}, kept ${skipped}, failed ${failed.length}`);
  if (failed.length) {
    console.error('\nFailed sources:\n  ' + failed.join('\n  '));
    process.exitCode = 1;
  }
}

main();
