import { PbfWriter } from 'pbf';
import { describe, expect, it } from 'vitest';
import { type OsmElement, parseOsm } from '../src/gen/features';
import { detectionKind, fetchDetections, mergeDetections, parseDetections } from '../src/gen/mapillary';

const zigzag = (n: number) => (n << 1) ^ (n >> 31);
/** A map tile with one layer of points, each with a `value`. */
function tile(layerName: string, points: [number, number, string][]): Uint8Array {
  const writer = new PbfWriter();
  const values = [...new Set(points.map((p) => p[2]))];
  writer.writeMessage(
    3,
    (_: unknown, layer: PbfWriter) => {
      layer.writeVarintField(15, 2);
      layer.writeStringField(1, layerName);
      for (const [x, y, value] of points) {
        layer.writeMessage(
          2,
          (__: unknown, feature: PbfWriter) => {
            feature.writePackedVarint(2, [0, values.indexOf(value)]);
            feature.writeVarintField(3, 1);
            feature.writePackedVarint(4, [9, zigzag(x), zigzag(y)]);
          },
          null,
        );
      }
      layer.writeStringField(3, 'value');
      for (const value of values) layer.writeMessage(4, (__: unknown, v: PbfWriter) => v.writeStringField(1, value), null);
      layer.writeVarintField(5, 4096);
    },
    null,
  );
  return writer.finish();
}

const n = 2 ** 14;
const tx = 8500;
const ty = 5400;
const lonAt = (u: number) => ((tx + u / 4096) / n) * 360 - 180;
const latAt = (v: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * (ty + v / 4096)) / n))) * 180) / Math.PI;
const whole = { west: lonAt(0), east: lonAt(4096), north: latAt(0), south: latAt(4096) };

describe('Mapillary detections', () => {
  it('knows which detected things are built, and as what', () => {
    expect(detectionKind('object--bench')).toBe('bench');
    expect(detectionKind('object--street-light')).toBe('lamp');
    expect(detectionKind('object--traffic-light--general-upright')).toBe('signal');
    expect(detectionKind('object--traffic-light--pedestrians')).toBeNull();
    expect(detectionKind('object--manhole')).toBeNull();
  });

  it('reads them from a tile whatever its layer is called', () => {
    const bytes = tile('point', [
      [1000, 1000, 'object--bench'],
      [2000, 2000, 'object--fire-hydrant'],
      [3000, 3000, 'object--manhole'],
      [5000, 100, 'object--bench'],
    ]);
    const found = parseDetections(bytes, tx, ty, whole);
    expect(found.map((d) => d.kind)).toEqual(['bench', 'hydrant']);
    expect(found[0].lon).toBeCloseTo(lonAt(1000), 6);
    expect(found[0].lat).toBeCloseTo(latAt(1000), 6);
    expect(parseDetections(tile('mly_map_feature_point', [[10, 10, 'object--trash-can']]), tx, ty, whole)).toHaveLength(1);
  });

  it('asks with the token given, and says when it is refused', async () => {
    const asked: string[] = [];
    const bbox = { west: lonAt(100), east: lonAt(200), north: latAt(100), south: latAt(200) };
    const answer = (status: number) =>
      (async (url: string) => {
        asked.push(url);
        return { ok: status === 200, status, arrayBuffer: async () => tile('point', [[150, 150, 'object--bench']]).slice().buffer };
      }) as unknown as typeof fetch;
    expect(await fetchDetections(bbox, 'MLY|1|abc', undefined, answer(200))).toHaveLength(1);
    expect(asked).toEqual([`https://tiles.mapillary.com/maps/vtp/mly_map_feature_point/2/14/${tx}/${ty}?access_token=MLY%7C1%7Cabc`]);
    await expect(fetchDetections(bbox, 'wrong', undefined, answer(401))).rejects.toThrow(/refused/);
    expect(await fetchDetections(bbox, 'x', undefined, answer(500))).toEqual([]);
  });

  it('adds what nobody mapped, once, and leaves what is mapped alone', () => {
    const grid = { bbox: { west: 0, south: 0, east: 0.0009, north: 0.0009 }, w: 100, h: 100, scale: 1 };
    const lon = (x: number) => (x / 100) * 0.0009;
    const lat = (z: number) => 0.0009 - (z / 100) * 0.0009;
    const node = (id: number, tags: Record<string, string>, x: number, z: number): OsmElement => ({ type: 'node', id, tags, lon: lon(x), lat: lat(z) });
    const features = parseOsm([node(1, { amenity: 'bench' }, 20, 20), node(2, { emergency: 'fire_hydrant' }, 60, 60)], grid);
    const at = (kind: 'bench' | 'hydrant' | 'lamp' | 'bin', x: number, z: number) => ({ kind, lon: lon(x), lat: lat(z) });
    const added = mergeDetections(
      features,
      [
        // The mapped bench seen again; a second bench seen from three photographs; a lamp; a bin; the mapped hydrant; something outside.
        at('bench', 22, 21),
        at('bench', 50, 20),
        at('bench', 52, 21),
        at('bench', 51, 19),
        at('lamp', 20, 21),
        at('bin', 80, 80),
        at('hydrant', 61, 59),
        at('bin', 150, 80),
      ],
      grid,
    );
    expect(added).toBe(3);
    expect(features.benches).toHaveLength(2);
    expect(features.lamps).toHaveLength(1);
    expect(features.props!.filter((p) => p.kind === 'bin')).toHaveLength(1);
    expect(features.props!.filter((p) => p.kind === 'hydrant')).toHaveLength(1);
  });
});
