import { describe, expect, it } from 'vitest';
import { BLOCKS } from '../src/gen/blocks';
import { MEASURED_FLAG, placeBuildings, writeBuildingColumn } from '../src/gen/buildings';
import { type BuildingFeature, ROOF } from '../src/gen/features';
import { WorldModel } from '../src/gen/model';
import { fetchRoofs, fromDutchGrid, hasRoofModels, parseRoofs, rasterRoofs, toDutchGrid } from '../src/gen/roofs3d';
import { applyMeasuredHeights, fetchSwissHeights, fromEarthCentred, hasSwissHeights, parseSwissTile } from '../src/gen/swiss';

describe('the Dutch national grid', () => {
  it('has its origin at the tower in Amersfoort and comes back to where it started', () => {
    const origin = toDutchGrid(5.38720621, 52.1551744);
    expect(origin.x).toBeCloseTo(155000, 3);
    expect(origin.y).toBeCloseTo(463000, 3);
    for (const [lon, lat] of [
      [4.885, 52.374],
      [6.568, 53.219],
      [5.69, 50.85],
      [3.6, 51.45],
    ]) {
      const there = toDutchGrid(lon, lat);
      const back = fromDutchGrid(there.x, there.y);
      // Within a quarter of a metre: 3e-6 degrees.
      expect(back.lon).toBeCloseTo(lon, 5);
      expect(back.lat).toBeCloseTo(lat, 5);
    }
    // Amsterdam lies 34 km west and 24 km north of Amersfoort.
    const amsterdam = toDutchGrid(4.885, 52.374);
    expect(amsterdam.x).toBeGreaterThan(120000);
    expect(amsterdam.x).toBeLessThan(122000);
    expect(amsterdam.y).toBeGreaterThan(486000);
    expect(amsterdam.y).toBeLessThan(489000);
  });

  it('knows where there are roofs to be had', () => {
    expect(hasRoofModels({ west: 4.88, south: 52.37, east: 4.89, north: 52.38 })).toBe(true);
    expect(hasRoofModels({ west: 9.94, south: 51.53, east: 9.95, north: 51.54 })).toBe(false);
    expect(hasSwissHeights({ west: 7.44, south: 46.94, east: 7.45, north: 46.95 })).toBe(true);
    expect(hasSwissHeights({ west: 4.88, south: 52.37, east: 4.89, north: 52.38 })).toBe(false);
  });
});

// A house of 10 by 8 m in the national grid, eaves at 5 m, ridge at 9 m along its length, on ground at 1 m above sea level.
const X = 121000;
const Y = 487000;
// Corners as the service gives them: whole millimetres from the corner the page names.
const corner = (x: number, y: number, z: number): [number, number, number] => [x * 1000, y * 1000, z * 1000];
const page = {
  numberMatched: 1,
  metadata: { transform: { scale: [0.001, 0.001, 0.001] as [number, number, number], translate: [X, Y, 0] as [number, number, number] } },
  features: [
    {
      vertices: [corner(0, 0, 6), corner(10, 0, 6), corner(10, 4, 10), corner(0, 4, 10), corner(10, 8, 6), corner(0, 8, 6), corner(0, 0, 1), corner(10, 0, 1)],
      CityObjects: {
        a: { type: 'Building', attributes: { b3_h_maaiveld: 1 }, children: ['a-0'] },
        'a-0': {
          type: 'BuildingPart',
          geometry: [
            { type: 'Solid', lod: '1.2', boundaries: [[[[0, 1, 4, 5]]]], semantics: { surfaces: [{ type: 'RoofSurface' }], values: [[0]] } },
            {
              type: 'Solid',
              lod: '2.2',
              boundaries: [[[[0, 1, 2, 3]], [[3, 2, 4, 5]], [[6, 7, 1, 0]]]],
              semantics: { surfaces: [{ type: 'RoofSurface' }, { type: 'WallSurface' }], values: [[0, 0, 1]] },
            },
          ],
        },
      },
    },
  ],
};

describe('measured roofs', () => {
  const at = fromDutchGrid(X, Y);
  // A grid of one metre cells with the house 20 cells in from its south-west corner.
  const span = fromDutchGrid(X + 40, Y + 40);
  const west = at.lon - (span.lon - at.lon) / 2;
  const south = at.lat - (span.lat - at.lat) / 2;
  const grid = { bbox: { west, south, east: west + (span.lon - at.lon) * 1.5, north: south + (span.lat - at.lat) * 1.5 }, w: 60, h: 60, scale: 1 };

  it('reads the roof faces of the most detailed model and leaves the walls', () => {
    const roofs = parseRoofs(page);
    expect(roofs).toHaveLength(1);
    expect(roofs[0].groundM).toBe(1);
    expect(roofs[0].faces).toHaveLength(2);
    expect(roofs[0].faces[0]).toHaveLength(12);
    expect(roofs[0].faces[0][2]).toBe(6);
  });

  it('lays them over the grid as heights above the ground', () => {
    const field = rasterRoofs(parseRoofs(page), grid);
    // South edge of the house: row 39 from the top; the ridge four metres further north.
    const height = (east: number, north: number) => field[Math.floor(40 - north) * 60 + Math.floor(20 + east)];
    expect(height(5, 0.5)).toBeCloseTo(5.5, 0);
    expect(height(5, 3.5)).toBeCloseTo(8.5, 0);
    expect(height(5, 7.5)).toBeCloseTo(5.5, 0);
    expect(height(15, 4)).toBe(0);
    expect(height(5, 12)).toBe(0);
  });

  it('gives a building the measured height and roof instead of the guessed ones', () => {
    const house: BuildingFeature = { id: 1, rings: [Float32Array.from([20, 32, 30, 32, 30, 40, 20, 40, 20, 32])], kind: 'house', heightM: 0, roofShape: ROOF.FLAT };
    const build = (measured: boolean) => {
      const m = new WorldModel(60, 60, 1);
      m.ground.fill(70);
      if (measured) m.roofM = rasterRoofs(parseRoofs(page), grid);
      placeBuildings(m, [house]);
      const top = (x: number, z: number) => {
        let highest = 0;
        let name = '';
        writeBuildingColumn(m, x, z, (y, id) => {
          if (y > highest) {
            highest = y;
            name = BLOCKS[id].name;
          }
        });
        return { y: highest, name };
      };
      return { m, top };
    };
    const guessed = build(false);
    const measured = build(true);
    expect(guessed.m.bStyle[0] & MEASURED_FLAG).toBe(0);
    expect(measured.m.bStyle[0] & MEASURED_FLAG).toBe(MEASURED_FLAG);
    // Mapped as flat, and flat without the survey: one height all over.
    expect(guessed.top(25, 33).y).toBe(guessed.top(25, 36).y);
    // Measured: the ridge, eight metres above the ground, stands three or four blocks over the eaves.
    const ridge = measured.top(25, 36).y;
    const eaves = measured.top(25, 33).y;
    expect(ridge - eaves).toBeGreaterThanOrEqual(2);
    expect(ridge).toBeGreaterThanOrEqual(70 + 8);
    expect(ridge).toBeLessThanOrEqual(70 + 10);
    expect(measured.top(25, 39).y).toBeLessThan(ridge);
  });

  it('asks for every page, and for nothing outside the Netherlands or where there is too much', async () => {
    const asked: string[] = [];
    const answer = (total: number) =>
      (async (url: string) => {
        asked.push(url);
        return { ok: true, json: async () => ({ ...page, numberMatched: total }) };
      }) as unknown as typeof fetch;
    const bbox = { west: 4.88, south: 52.37, east: 4.89, north: 52.38 };
    expect(await fetchRoofs({ west: 9.94, south: 51.53, east: 9.95, north: 51.54 }, undefined, answer(1))).toBeNull();
    expect(asked).toHaveLength(0);
    const roofs = await fetchRoofs(bbox, undefined, answer(250));
    expect(asked).toHaveLength(3);
    expect(asked[0]).toMatch(/bbox=\d+,\d+,\d+,\d+&limit=100&offset=1$/);
    expect(asked[2]).toMatch(/offset=201$/);
    expect(roofs).toHaveLength(3);
    asked.length = 0;
    expect(await fetchRoofs(bbox, undefined, answer(9000))).toBeNull();
    expect(asked).toHaveLength(1);
  });
});

/** A tile of Swiss buildings with only what is read of it: the header and the list of attributes. */
function swissTile(table: Record<string, unknown>): Uint8Array {
  const text = new TextEncoder().encode(JSON.stringify(table));
  const bytes = new Uint8Array(28 + 4 + text.length);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode('b3dm'));
  view.setUint32(4, 1, true);
  view.setUint32(8, bytes.length, true);
  view.setUint32(12, 4, true);
  view.setUint32(20, text.length, true);
  bytes.set(new TextEncoder().encode('{}  '), 28);
  bytes.set(text, 32);
  return bytes;
}

describe('Swiss building heights', () => {
  const tile = swissTile({
    Longitude: [7.4474, 7.4478, 7.4482],
    Latitude: [46.948, 46.9481, 46.9482],
    DACH_MAX: [552, 560.5, 548],
    DACH_MIN: [548, 560.2, 547],
    GELAENDEPUNKT: [540, 545, 547.5],
    NAME_KOMPLETT: ['a'],
  });

  it('reads ground, eaves and ridge from a tile and drops what cannot be', () => {
    const heights = parseSwissTile(tile);
    // The third stands half a metre tall: a slip, left out.
    expect(heights).toHaveLength(2);
    expect(heights[0]).toMatchObject({ heightM: 12, roofM: 4 });
    expect(heights[1].roofM).toBeCloseTo(0.3, 5);
    expect(parseSwissTile(new Uint8Array(10))).toEqual([]);
    expect(parseSwissTile(swissTile({ Longitude: [7.4], Latitude: [46.9], Height: [9] }))).toEqual([]);
  });

  it('finds a place on Earth from its distance to the centre', () => {
    const at = fromEarthCentred(4372565.5, 563187.25, 4593681.1);
    expect(at.lon).toBeCloseTo(7.3393, 3);
    expect(at.lat).toBeCloseTo(46.3695, 3);
  });

  it('gives each building the height measured inside its outline', () => {
    const grid = { bbox: { west: 7.447, south: 46.9475, east: 7.449, north: 46.9485 }, w: 152, h: 111, scale: 1 };
    const x = (lon: number) => ((lon - 7.447) / 0.002) * 152;
    const z = (lat: number) => ((46.9485 - lat) / 0.001) * 111;
    const around = (lon: number, lat: number) =>
      Float32Array.from([x(lon) - 5, z(lat) - 5, x(lon) + 5, z(lat) - 5, x(lon) + 5, z(lat) + 5, x(lon) - 5, z(lat) + 5, x(lon) - 5, z(lat) - 5]);
    const buildings: BuildingFeature[] = [
      { id: 1, rings: [around(7.4474, 46.948)], kind: 'commercial', heightM: 0 },
      { id: 2, rings: [around(7.4478, 46.9481)], kind: 'house', heightM: 30 },
      { id: 3, rings: [around(7.4486, 46.9478)], kind: 'house', heightM: 7 },
    ];
    expect(applyMeasuredHeights(buildings, parseSwissTile(tile), grid)).toBe(2);
    // A roof four metres tall is pitched, whatever a shop would otherwise get.
    expect(buildings[0]).toMatchObject({ heightM: 12, roofHeightM: 4, roofShape: ROOF.GABLED });
    // The tagged thirty metres give way to the measured fifteen and a half, under a flat roof.
    expect(buildings[1].heightM).toBeCloseTo(15.5, 5);
    expect(buildings[1].roofShape).toBe(ROOF.FLAT);
    expect(buildings[2]).toMatchObject({ heightM: 7 });
    expect(buildings[2].roofShape).toBeUndefined();
  });

  it('walks the tree of tiles down to the area and reads only what lies in it', async () => {
    const rad = Math.PI / 180;
    const region = (west: number, south: number, east: number, north: number) => ({ region: [west * rad, south * rad, east * rad, north * rad, 0, 4000] });
    const asked: string[] = [];
    const files: Record<string, unknown> = {
      'https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/tileset.json': {
        root: { children: [{ boundingVolume: region(5.9, 45.8, 10.5, 47.8), content: { uri: '2026/a/tileset.json' } }] },
      },
      'https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/2026/a/tileset.json': {
        root: {
          boundingVolume: region(7, 46, 8, 47),
          children: [
            { boundingVolume: region(7.44, 46.94, 7.45, 46.95), content: { uri: '11/1/2.b3dm' } },
            { boundingVolume: region(7.6, 46.7, 7.7, 46.8), content: { uri: '11/9/9.b3dm' } },
          ],
        },
      },
    };
    const answer = (async (url: string) => {
      asked.push(url);
      return url.endsWith('.b3dm') ? { ok: true, arrayBuffer: async () => tile.buffer } : { ok: true, json: async () => files[url] };
    }) as unknown as typeof fetch;
    const heights = await fetchSwissHeights({ west: 7.447, south: 46.9475, east: 7.44785, north: 46.9485 }, undefined, answer);
    expect(asked).toEqual([
      'https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/tileset.json',
      'https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/2026/a/tileset.json',
      'https://3d.geo.admin.ch/ch.swisstopo.swissbuildings3d.3d/v1/2026/a/11/1/2.b3dm',
    ]);
    // Two buildings in the tile, both in the area.
    expect(heights).toHaveLength(2);
  });
});
