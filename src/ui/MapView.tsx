import { type GeoJSONSource, type ImageSource, Map as MapLibre, type MapMouseEvent, type MapTouchEvent, Marker, NavigationControl, setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { useEffect, useRef } from 'react';
import { type Bbox, bboxAround, bboxFromCorners, bboxSizeMeters, clampBboxFromAnchor, gridSize, MAX_BLOCKS, metersPerDegree, MIN_BLOCKS, type Scale } from '../lib/geo';

setWorkerUrl(workerUrl);

/** The largest side an area may have: the coarsest scale at full world size. */
const MAX_SIDE_M = MAX_BLOCKS * 10;
const MIN_SIDE_M = MIN_BLOCKS;
const DEFAULT_SIDE_M = 600;

export interface MapFocus {
  center: [number, number];
  bounds?: [number, number, number, number];
  /** Changes whenever the map should move again. */
  key: number;
}

interface Props {
  roi: Bbox | null;
  scale: Scale | null;
  drawing: boolean;
  locked: boolean;
  focus: MapFocus | null;
  /** Picture of the finished world, laid over the area it was made from. */
  overlay: { url: string; bbox: Bbox } | null;
  onRoiChange: (roi: Bbox) => void;
  onDrawEnd: () => void;
  initialView: { center: [number, number]; zoom: number };
}

type LngLat = { lng: number; lat: number };

const EMPTY = { type: 'FeatureCollection' as const, features: [] };

function outline(b: Bbox) {
  return {
    type: 'Feature' as const,
    properties: {},
    geometry: {
      type: 'Polygon' as const,
      coordinates: [
        [
          [b.west, b.north],
          [b.east, b.north],
          [b.east, b.south],
          [b.west, b.south],
          [b.west, b.north],
        ],
      ],
    },
  };
}

/** One line per chunk border (16 blocks), which is how Minecraft divides a world. */
function chunkGrid(b: Bbox, scale: number) {
  const m = metersPerDegree((b.south + b.north) / 2);
  const stepLon = (16 * scale) / m.lon;
  const stepLat = (16 * scale) / m.lat;
  const lines: number[][][] = [];
  for (let lon = b.west + stepLon; lon < b.east - stepLon * 0.05; lon += stepLon)
    lines.push([
      [lon, b.south],
      [lon, b.north],
    ]);
  for (let lat = b.north - stepLat; lat > b.south + stepLat * 0.05; lat -= stepLat)
    lines.push([
      [b.west, lat],
      [b.east, lat],
    ]);
  return { type: 'Feature' as const, properties: {}, geometry: { type: 'MultiLineString' as const, coordinates: lines } };
}

function corners(b: Bbox): LngLat[] {
  return [
    { lng: b.west, lat: b.north },
    { lng: b.east, lat: b.north },
    { lng: b.east, lat: b.south },
    { lng: b.west, lat: b.south },
  ];
}

export function MapView(props: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibre | null>(null);
  const handles = useRef<Marker[]>([]);
  const badge = useRef<Marker | null>(null);
  const ready = useRef(false);
  // Event handlers registered once read the latest props through this.
  const latest = useRef(props);
  latest.current = props;

  // Create the map once.
  useEffect(() => {
    const map = new MapLibre({
      container: container.current!,
      style: 'https://tiles.openfreemap.org/styles/liberty',
      center: props.initialView.center,
      zoom: props.initialView.zoom,
      // Start with the whole example area in view, also on a phone where the map is small.
      ...(props.roi
        ? {
            bounds: [
              [props.roi.west, props.roi.south],
              [props.roi.east, props.roi.north],
            ] as [[number, number], [number, number]],
            fitBoundsOptions: { padding: 48, maxZoom: props.initialView.zoom },
          }
        : {}),
      maxPitch: 0,
      dragRotate: false,
      pitchWithRotate: false,
      attributionControl: { compact: true },
    });
    mapRef.current = map;
    map.touchZoomRotate.disableRotation();
    map.keyboard.disableRotation();
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');

    const sizeOk = (b: Bbox) => {
      const s = bboxSizeMeters(b);
      return s.width >= MIN_SIDE_M && s.height >= MIN_SIDE_M;
    };

    // --- Corner handles ----------------------------------------------------
    handles.current = [0, 1, 2, 3].map((index) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'roi-handle';
      el.setAttribute('aria-label', 'Drag to resize the area');
      const marker = new Marker({ element: el, draggable: true });
      let anchor: LngLat | null = null;
      marker.on('dragstart', () => {
        const roi = latest.current.roi;
        if (roi) anchor = corners(roi)[(index + 2) % 4];
      });
      marker.on('drag', () => {
        if (!anchor || latest.current.locked) return;
        const next = bboxFromCorners(anchor, clampBboxFromAnchor(anchor, marker.getLngLat(), MAX_SIDE_M));
        if (sizeOk(next)) latest.current.onRoiChange(next);
      });
      marker.on('dragend', () => {
        anchor = null;
        // Snap the handle back onto the (possibly clamped) corner.
        const roi = latest.current.roi;
        if (roi) marker.setLngLat(corners(roi)[index]);
      });
      return marker;
    });
    const badgeEl = document.createElement('div');
    badgeEl.className = 'roi-badge';
    badge.current = new Marker({ element: badgeEl, anchor: 'bottom', offset: [0, -12] });

    // --- Drawing a new area and moving the existing one ---------------------
    let drawAnchor: LngLat | null = null;
    let drawStartPx: { x: number; y: number } | null = null;
    let moveFrom: { at: LngLat; roi: Bbox } | null = null;

    const down = (e: MapMouseEvent | MapTouchEvent) => {
      const p = latest.current;
      if (p.locked) return;
      if ('touches' in e.originalEvent && e.originalEvent.touches.length > 1) return;
      if (p.drawing) {
        e.preventDefault();
        drawAnchor = e.lngLat;
        drawStartPx = e.point;
        return;
      }
      if (p.roi && map.queryRenderedFeatures(e.point, { layers: ['roi-fill'] }).length > 0) {
        e.preventDefault();
        moveFrom = { at: e.lngLat, roi: p.roi };
        map.getCanvas().style.cursor = 'grabbing';
      }
    };
    const move = (e: MapMouseEvent | MapTouchEvent) => {
      const p = latest.current;
      if (drawAnchor) {
        const next = bboxFromCorners(drawAnchor, clampBboxFromAnchor(drawAnchor, e.lngLat, MAX_SIDE_M));
        if (next.east > next.west && next.north > next.south) p.onRoiChange(next);
        return;
      }
      if (moveFrom) {
        // Keep the size in metres: the same box covers fewer degrees of longitude nearer the poles.
        const r = moveFrom.roi;
        const size = bboxSizeMeters(r);
        const center = { lng: (r.west + r.east) / 2 + e.lngLat.lng - moveFrom.at.lng, lat: (r.south + r.north) / 2 + e.lngLat.lat - moveFrom.at.lat };
        if (Math.abs(center.lat) < 80) p.onRoiChange(bboxAround(center, size.width, size.height));
        return;
      }
      if (!p.drawing && !p.locked && 'buttons' in e.originalEvent) {
        const over = p.roi !== null && map.queryRenderedFeatures(e.point, { layers: ['roi-fill'] }).length > 0;
        map.getCanvas().style.cursor = over ? 'move' : '';
      }
    };
    const up = (e: MapMouseEvent | MapTouchEvent) => {
      const p = latest.current;
      if (drawAnchor && drawStartPx) {
        const dragged = Math.hypot(e.point.x - drawStartPx.x, e.point.y - drawStartPx.y) > 8;
        const drawn = bboxFromCorners(drawAnchor, clampBboxFromAnchor(drawAnchor, e.lngLat, MAX_SIDE_M));
        // A click, or a box too small to be a world, places a default-sized area instead.
        p.onRoiChange(dragged && sizeOk(drawn) ? drawn : bboxAround(drawAnchor, DEFAULT_SIDE_M, DEFAULT_SIDE_M));
        drawAnchor = null;
        drawStartPx = null;
        p.onDrawEnd();
      }
      if (moveFrom) {
        moveFrom = null;
        map.getCanvas().style.cursor = '';
      }
    };
    map.on('mousedown', down);
    map.on('touchstart', down);
    map.on('mousemove', move);
    map.on('touchmove', move);
    map.on('mouseup', up);
    map.on('touchend', up);
    // Releasing the button outside the map must not leave a drag hanging.
    const release = () => {
      if (drawAnchor) {
        drawAnchor = null;
        drawStartPx = null;
        latest.current.onDrawEnd();
      }
      moveFrom = null;
    };
    window.addEventListener('mouseup', release);
    window.addEventListener('blur', release);

    // The grid only helps while chunks are big enough on screen to tell apart.
    const updateGridVisibility = () => {
      const p = latest.current;
      if (!map.getLayer('roi-grid') || !p.roi || !p.scale) return;
      const lat = (p.roi.south + p.roi.north) / 2;
      const metersPerPixel = (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
      const chunkPx = (16 * p.scale) / metersPerPixel;
      map.setPaintProperty('roi-grid', 'line-opacity', chunkPx >= 7 ? 0.55 : 0);
    };
    map.on('zoom', updateGridVisibility);

    map.on('load', () => {
      map.addSource('world', {
        type: 'image',
        url: 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==',
        coordinates: [
          [0, 1],
          [1, 1],
          [1, 0],
          [0, 0],
        ],
      });
      map.addLayer({ id: 'world', type: 'raster', source: 'world', layout: { visibility: 'none' }, paint: { 'raster-resampling': 'nearest', 'raster-fade-duration': 0 } });
      map.addSource('roi', { type: 'geojson', data: EMPTY });
      map.addSource('roi-grid', { type: 'geojson', data: EMPTY });
      map.addLayer({ id: 'roi-fill', type: 'fill', source: 'roi', paint: { 'fill-color': '#ffc83d', 'fill-opacity': 0.14 } });
      map.addLayer({ id: 'roi-grid', type: 'line', source: 'roi-grid', paint: { 'line-color': '#16211c', 'line-width': 1, 'line-opacity': 0.55 } });
      map.addLayer({ id: 'roi-casing', type: 'line', source: 'roi', paint: { 'line-color': '#16211c', 'line-width': 6 } });
      map.addLayer({ id: 'roi-line', type: 'line', source: 'roi', paint: { 'line-color': '#ffc83d', 'line-width': 3 } });
      ready.current = true;
      sync();
    });

    const sync = () => {
      if (!ready.current) return;
      const p = latest.current;
      const roi = p.roi;
      (map.getSource('roi') as GeoJSONSource).setData(roi ? outline(roi) : EMPTY);
      const showGrid = roi && p.scale && !p.overlay;
      (map.getSource('roi-grid') as GeoJSONSource).setData(showGrid ? chunkGrid(roi, p.scale!) : EMPTY);
      map.setPaintProperty('roi-fill', 'fill-opacity', p.overlay ? 0 : 0.14);
      updateGridVisibility();

      if (p.overlay) {
        const b = p.overlay.bbox;
        (map.getSource('world') as ImageSource).updateImage({
          url: p.overlay.url,
          coordinates: [
            [b.west, b.north],
            [b.east, b.north],
            [b.east, b.south],
            [b.west, b.south],
          ],
        });
        map.setLayoutProperty('world', 'visibility', 'visible');
      } else {
        map.setLayoutProperty('world', 'visibility', 'none');
      }

      const showHandles = roi !== null && !p.locked && !p.overlay;
      handles.current.forEach((marker, i) => {
        if (showHandles) marker.setLngLat(corners(roi)[i]).addTo(map);
        else marker.remove();
      });
      if (roi && !p.overlay) {
        const size = bboxSizeMeters(roi);
        const el = badge.current!.getElement();
        if (p.scale) {
          const g = gridSize(roi, p.scale);
          el.textContent = `${g.w.toLocaleString('en')} × ${g.h.toLocaleString('en')} blocks`;
          el.classList.remove('is-over');
        } else {
          el.textContent = `Too large: ${(Math.max(size.width, size.height) / 1000).toFixed(1)} km`;
          el.classList.add('is-over');
        }
        badge.current!.setLngLat({ lng: (roi.west + roi.east) / 2, lat: roi.north }).addTo(map);
      } else {
        badge.current!.remove();
      }
    };
    syncRef.current = sync;

    return () => {
      window.removeEventListener('mouseup', release);
      window.removeEventListener('blur', release);
      ready.current = false;
      map.remove();
      mapRef.current = null;
    };
    // The map is created once; later prop changes go through `latest` and `sync`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const syncRef = useRef<() => void>(() => {});
  useEffect(() => {
    syncRef.current();
  }, [props.roi, props.scale, props.locked, props.overlay]);

  // Drawing mode: crosshair, and the map must not pan under the drag.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = props.drawing ? 'crosshair' : '';
    if (props.drawing) {
      map.dragPan.disable();
      map.boxZoom.disable();
      map.doubleClickZoom.disable();
    } else {
      map.dragPan.enable();
      map.boxZoom.enable();
      map.doubleClickZoom.enable();
    }
  }, [props.drawing]);

  useEffect(() => {
    const map = mapRef.current;
    const focus = props.focus;
    if (!map || !focus) return;
    // A village or a lake is shown whole. A whole municipality or country is
    // not: the area dropped on it would be a speck, so go to its middle instead.
    const [w, s, e, n] = focus.bounds ?? [0, 0, 0, 0];
    const compact = focus.bounds !== undefined && (n - s) * 111_000 < 5000 && (e - w) * 111_000 * Math.cos((focus.center[1] * Math.PI) / 180) < 5000;
    if (compact) {
      map.fitBounds(
        [
          [w, s],
          [e, n],
        ],
        { padding: 60, maxZoom: 16, duration: 900 },
      );
    } else {
      map.flyTo({ center: focus.center, zoom: focus.bounds ? 13.5 : 15, duration: 900 });
    }
    // Only a new key moves the map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.focus?.key]);

  return <div ref={container} className="map" />;
}
