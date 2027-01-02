import { describe, expect, it } from 'vitest';
import { parseOsm } from '../src/gen/features';
import { fetchRegisterTrees, mergeRegisterTrees, registerFor, REGISTERS } from '../src/gen/registers';
import { toDutchGrid } from '../src/gen/roofs3d';
import { TREE, treeOfGenus } from '../src/gen/trees';

const register = (city: string) => REGISTERS.find((r) => r.city === city)!;
const feature = (lon: number, lat: number, properties: Record<string, unknown>, type = 'Point') => ({
  type: 'Feature',
  properties,
  geometry: { type, coordinates: type === 'MultiPoint' ? [[lon, lat]] : [lon, lat] },
});

describe('city tree registers', () => {
  it('knows which city an area lies in, and that most lie in none', () => {
    expect(registerFor({ west: 13.4, south: 52.51, east: 13.41, north: 52.52 })?.city).toBe('Berlin');
    expect(registerFor({ west: -74.01, south: 40.7, east: -74.0, north: 40.71 })?.city).toBe('New York');
    expect(registerFor({ west: 9.94, south: 51.53, east: 9.95, north: 51.54 })).toBeNull();
    // Half in, half out: not asked, rather than half a town of trees.
    expect(registerFor({ west: 13.07, south: 52.5, east: 13.09, north: 52.51 })).toBeNull();
  });

  it('reads each city’s answer as that city writes it', () => {
    expect(register('Berlin').read({ features: [feature(13.4, 52.52, { gattung: 'TILIA', art_bot: 'Tilia cordata', baumhoehe: 12 })] })).toEqual([
      { lon: 13.4, lat: 52.52, name: 'Tilia cordata', heightM: 12 },
    ]);
    expect(register('Hamburg').read({ features: [feature(9.99, 53.55, { gattung_latein: 'Quercus', art_latein: '' }, 'MultiPoint')] })).toEqual([
      { lon: 9.99, lat: 53.55, name: 'Quercus' },
    ]);
    expect(register('Vienna').read({ features: [feature(16.36, 48.2, { GATTUNG_ART: 'Celtis australis (Südlicher Zürgelbaum)', BAUMHOEHE_TXT: '6-10 m' })] })).toEqual([
      { lon: 16.36, lat: 48.2, name: 'Celtis australis', heightM: 8 },
    ]);
    expect(register('Paris').read({ features: [feature(2.34, 48.85, { genre: 'Platanus', espece: 'x hispanica', hauteurenm: 0 })] })).toEqual([
      { lon: 2.34, lat: 48.85, name: 'Platanus x hispanica', heightM: undefined },
    ]);
    const rd = toDutchGrid(4.885, 52.374);
    const [elm] = register('Amsterdam').read({ features: [feature(rd.x, rd.y, { soortnaam: "Ulmus 'New Horizon'", boomhoogteklasse_actueel: 'c. 9 tot 12 m.' })] });
    expect(elm).toMatchObject({ name: "Ulmus 'New Horizon'", heightM: 10.5 });
    expect(elm.lon).toBeCloseTo(4.885, 5);
    expect(elm.lat).toBeCloseTo(52.374, 5);
    expect(register('New York').read([{ genusspecies: 'Quercus phellos - willow oak', location: { type: 'Point', coordinates: [-74.0, 40.7] } }, { genusspecies: 'x' }])).toEqual([
      { lon: -74.0, lat: 40.7, name: 'Quercus phellos' },
    ]);
  });

  it('builds the trees cities plant as the nearest kind there is', () => {
    expect(treeOfGenus('Gleditsia triacanthos', undefined)).toBe(TREE.OAK);
    expect(treeOfGenus('CELTIS', undefined)).toBe(TREE.ROUND);
    expect(treeOfGenus('Ginkgo biloba', undefined)).toBe(TREE.BIRCH);
    expect(treeOfGenus('Jungbaum wird gepflanzt', undefined)).toBe(-1);
  });

  it('asks again where a service stumbles, and sets right an answer with north first', async () => {
    const bbox = { west: 16.36, south: 48.2, east: 16.37, north: 48.21 };
    let calls = 0;
    const stumbling = (async () => {
      calls++;
      // North before east, as some services answer.
      return calls < 3
        ? { ok: false, status: 500 }
        : { ok: true, json: async () => ({ features: [feature(48.205, 16.365, { GATTUNG_ART: 'Tilia cordata' }), feature(48.3, 16.5, { GATTUNG_ART: 'Acer' })] }) };
    }) as unknown as typeof fetch;
    const found = await fetchRegisterTrees(bbox, undefined, stumbling);
    expect(calls).toBe(3);
    expect(found?.credit).toBe('Stadt Wien, data.wien.gv.at');
    // The second tree lies outside the area asked for.
    expect(found?.trees).toEqual([{ lon: 16.365, lat: 48.205, name: 'Tilia cordata', heightM: undefined }]);
    // Berlin is not asked twice: a failure there is a failure.
    const failing = (async () => ({ ok: false, status: 503 })) as unknown as typeof fetch;
    await expect(fetchRegisterTrees({ west: 13.4, south: 52.51, east: 13.41, north: 52.52 }, undefined, failing)).rejects.toThrow(/Berlin/);
    expect(await fetchRegisterTrees({ west: 9.94, south: 51.53, east: 9.95, north: 51.54 }, undefined, failing)).toBeNull();
  });

  it('adds the register’s trees to the mapped ones and tells a mapped tree what it is', () => {
    const grid = { bbox: { west: 0, south: 0, east: 0.0009, north: 0.0009 }, w: 100, h: 100, scale: 1 };
    const lon = (x: number) => (x / 100) * 0.0009;
    const lat = (z: number) => 0.0009 - (z / 100) * 0.0009;
    const features = parseOsm(
      [
        { type: 'node', id: 1, tags: { natural: 'tree' }, lon: lon(20), lat: lat(20) },
        { type: 'node', id: 2, tags: { natural: 'tree', genus: 'Betula', height: '9' }, lon: lon(60), lat: lat(60) },
      ],
      grid,
    );
    const used = mergeRegisterTrees(
      features,
      [
        { lon: lon(21), lat: lat(21), name: 'Quercus robur', heightM: 18 },
        { lon: lon(61), lat: lat(60), name: 'Tilia cordata', heightM: 14 },
        { lon: lon(80), lat: lat(30), name: 'Platanus x hispanica', heightM: 400 },
        { lon: lon(40), lat: lat(80), name: 'Unknown' },
        { lon: lon(140), lat: lat(80), name: 'Acer' },
      ],
      grid,
    );
    // The bare tree learns it is an oak; two new ones; the birch stays a birch; the one outside is left.
    expect(used).toBe(3);
    expect(features.trees).toHaveLength(4);
    expect(features.trees[0]).toMatchObject({ kind: TREE.OAK, heightM: 18 });
    expect(features.trees[1]).toMatchObject({ kind: TREE.BIRCH, heightM: 9 });
    // A plane of four hundred metres is a slip of the register: the tree stands, its height is left to the survey.
    expect(features.trees[2]).toMatchObject({ kind: TREE.ROUND, heightM: undefined });
    expect(features.trees[3].kind).toBeUndefined();
  });
});
