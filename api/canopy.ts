// Relay for tree heights (see src/gen/canopy.ts): reads the part of the canopy
// height map that covers the asked area and answers with a small grid of
// heights. It exists only because browsers may not read those files directly;
// it keeps nothing and asks nobody else.
import { CANOPY_SPAN, readCanopy } from '../src/gen/canopy';
import { packLandcover } from '../src/gen/landcover';

export const config = { runtime: 'edge' };

const headers = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=86400, s-maxage=2592000' };

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== 'GET') return new Response('Only GET', { status: 405, headers: { Allow: 'GET' } });
  const parts = (new URL(request.url).searchParams.get('bbox') ?? '').split(',').map(Number);
  const [west, south, east, north] = parts;
  const valid =
    parts.length === 4 &&
    parts.every(Number.isFinite) &&
    west >= -180 &&
    east <= 180 &&
    south >= -85 &&
    north <= 85 &&
    east > west &&
    north > south &&
    east - west <= CANOPY_SPAN &&
    north - south <= CANOPY_SPAN;
  if (!valid) return new Response('bbox=west,south,east,north in degrees, at most 0.06 a side', { status: 400 });
  try {
    const canopy = await readCanopy({ west, south, east, north });
    if (!canopy) return new Response(null, { status: 204, headers });
    return new Response(packLandcover(canopy).buffer as ArrayBuffer, { headers: { ...headers, 'Content-Type': 'application/octet-stream' } });
  } catch (err) {
    return new Response(err instanceof Error ? err.message : 'Could not read tree heights', { status: 502 });
  }
}
