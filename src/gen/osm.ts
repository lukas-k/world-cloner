// Map features from OpenStreetMap through the public Overpass API.
import type { Bbox } from '../lib/geo';
import type { OsmElement } from './features';

const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];

/** The finer the scale, the more kinds of things are worth asking for. */
export function buildQuery(bbox: Bbox, scale: number): string {
  const box = `${bbox.south.toFixed(6)},${bbox.west.toFixed(6)},${bbox.north.toFixed(6)},${bbox.east.toFixed(6)}`;
  const natural = '^(water|wood|scrub|heath|grassland|fell|wetland|beach|sand|dune|bare_rock|scree|shingle|glacier|coastline|tree_row)$';
  const parts = [
    `way["natural"~"${natural}"]`,
    `relation["natural"~"${natural}"]["type"="multipolygon"]`,
    `way["landuse"]`,
    `relation["landuse"]["type"="multipolygon"]`,
    `way["leisure"~"^(park|garden|pitch|playground|golf_course|swimming_pool|dog_park|common)$"]`,
    `relation["leisure"~"^(park|garden|pitch|golf_course|common)$"]["type"="multipolygon"]`,
    `relation["waterway"]["type"="multipolygon"]`,
    `way["aeroway"~"^(runway|taxiway|apron)$"]`,
  ];
  if (scale <= 2) {
    parts.push(
      `way["building"]`,
      `relation["building"]["type"="multipolygon"]`,
      `way["building:part"]`,
      `relation["building:part"]["type"="multipolygon"]`,
      `way["highway"]`,
      `relation["highway"]["type"="multipolygon"]`,
      `way["railway"~"^(rail|light_rail|narrow_gauge|subway)$"]`,
      `way["waterway"]`,
      `way["amenity"="parking"]`,
      `way["man_made"="pier"]`,
      `way["barrier"~"^(hedge|wall|fence|retaining_wall|city_wall|guard_rail)$"]`,
      `node["natural"="tree"]`,
      `node["highway"~"^(street_lamp|crossing|bus_stop|traffic_signals)$"]`,
      `node["amenity"~"^(bench|waste_basket|post_box|bicycle_parking|fountain|restaurant|cafe|bar|pub|fast_food|bank|pharmacy|post_office|ice_cream|biergarten|cinema|theatre|library|fuel|doctors|dentist)$"]`,
      `node["shop"]`,
      `node["emergency"="fire_hydrant"]`,
      `node["barrier"="bollard"]`,
      `node["power"~"^(pole|tower)$"]`,
      `way["power"~"^(line|minor_line)$"]`,
      `node["man_made"="flagpole"]`,
      `node["railway"~"^(station|halt|tram_stop)$"]`,
      `way["railway"="platform"]`,
      `way["public_transport"="platform"]`,
      `node["historic"~"^(memorial|monument)$"]`,
      // Places to send a visitor to, for the guide.
      `nwr["tourism"~"^(attraction|museum|gallery|viewpoint|zoo|theme_park|aquarium)$"]["name"]`,
      `way["historic"]["name"]`,
      `node["natural"="peak"]["name"]`,
      `nwr["man_made"~"^(tower|lighthouse|windmill)$"]["name"]`,
      `node["leisure"="picnic_table"]`,
      `node["tourism"="information"]`,
      `node["playground"]`,
      `node["addr:housenumber"]`,
      `way["amenity"="grave_yard"]`,
      `node["entrance"]`,
      `way["man_made"="bridge"]`,
      `relation["man_made"="bridge"]["type"="multipolygon"]`,
    );
  } else {
    const roads =
      scale <= 5
        ? 'motorway|trunk|primary|secondary|tertiary|unclassified|residential|motorway_link|trunk_link|primary_link'
        : 'motorway|trunk|primary|secondary|tertiary|motorway_link|trunk_link';
    parts.push(
      `way["highway"~"^(${roads})$"]`,
      `way["railway"="rail"]`,
      `way["waterway"~"^(${scale <= 5 ? 'river|canal|stream|riverbank|dock' : 'river|canal|riverbank|dock'})$"]`,
    );
  }
  return `[out:json][timeout:60][maxsize:1073741824][bbox:${box}];(${parts.join(';')};);out geom qt;`;
}

export interface OsmManners {
  /** Servers not to ask: they turned this site away before. */
  skip?: readonly string[];
  /** Called when a server turns the request away for where it comes from, so it is not asked again. */
  onRefused?: (endpoint: string) => void;
}

export async function fetchOsm(bbox: Bbox, scale: number, signal?: AbortSignal, manners: OsmManners = {}): Promise<OsmElement[]> {
  const body = `data=${encodeURIComponent(buildQuery(bbox, scale))}`;
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' };
  // Outside a browser there is no User-Agent, and the main server refuses requests without one.
  if (typeof navigator === 'undefined' || !navigator.userAgent || /^node/i.test(navigator.userAgent)) headers['User-Agent'] = 'world-cloner-cli/0.1';
  let lastError = 'no answer';
  for (const endpoint of ENDPOINTS) {
    if (manners.skip?.includes(endpoint)) continue;
    // Each server gets a little longer than the query may run before the next one is tried.
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), 75_000);
    const onAbort = () => timeout.abort();
    signal?.addEventListener('abort', onAbort);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        body,
        headers,
        signal: timeout.signal,
      });
      if (!res.ok) {
        if (res.status === 403 || res.status === 406) manners.onRefused?.(endpoint);
        lastError = `server answered ${res.status}`;
        continue;
      }
      const json = (await res.json()) as { elements?: OsmElement[]; remark?: string };
      if (!Array.isArray(json.elements)) {
        lastError = 'unexpected answer';
        continue;
      }
      // Overpass reports a query that ran out of time or memory as a remark on a partial result.
      if (json.remark && /error|timed out|out of memory/i.test(json.remark)) {
        lastError = 'the map server ran out of time';
        continue;
      }
      return json.elements;
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err instanceof Error ? err.message : 'network error';
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }
  throw new Error(`Could not load map data (${lastError})`);
}
