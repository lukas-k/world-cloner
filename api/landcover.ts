// Relay for land cover data (see src/gen/landcover.ts): reads the part of the
// ESA WorldCover files that covers the asked area and answers with a small
// grid of classes. It exists only because browsers may not read those files
// directly; it keeps nothing and asks nobody else.
import { MAX_SPAN, packLandcover, readLandcover } from '../src/gen/landcover';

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
    south >= -90 &&
    north <= 90 &&
    east > west &&
    north > south &&
    east - west <= MAX_SPAN &&
    north - south <= MAX_SPAN;
  if (!valid) return new Response('bbox=west,south,east,north in degrees, at most 0.4 a side', { status: 400 });
  try {
    const cover = await readLandcover({ west, south, east, north });
    if (!cover) return new Response(null, { status: 204, headers });
    return new Response(packLandcover(cover).buffer as ArrayBuffer, { headers: { ...headers, 'Content-Type': 'application/octet-stream' } });
  } catch (err) {
    return new Response(err instanceof Error ? err.message : 'Could not read land cover', { status: 502 });
  }
}
