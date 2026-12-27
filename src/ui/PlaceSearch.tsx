import { useEffect, useId, useRef, useState } from 'react';

export interface Place {
  label: string;
  detail: string;
  center: [number, number];
  /** west, south, east, north */
  bounds?: [number, number, number, number];
}

interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: { name?: string; street?: string; housenumber?: string; city?: string; state?: string; country?: string; extent?: [number, number, number, number] };
}

async function searchPlaces(query: string, signal: AbortSignal): Promise<Place[]> {
  const res = await fetch(`https://photon.komoot.io/api/?limit=6&lang=en&q=${encodeURIComponent(query)}`, { signal });
  if (!res.ok) throw new Error('search failed');
  const json = (await res.json()) as { features: PhotonFeature[] };
  return json.features.map((f) => {
    const p = f.properties;
    const label = p.name ?? [p.street, p.housenumber].filter(Boolean).join(' ') ?? 'Unnamed place';
    const detail = [p.city !== label ? p.city : undefined, p.state, p.country].filter(Boolean).join(', ');
    // Photon gives extents as west, north, east, south.
    const e = p.extent;
    return { label: label || 'Unnamed place', detail, center: f.geometry.coordinates, bounds: e ? [e[0], e[3], e[2], e[1]] : undefined };
  });
}

export function PlaceSearch({ onPick, disabled }: { onPick: (place: Place) => void; disabled?: boolean }) {
  const [query, setQuery] = useState('');
  const [places, setPlaces] = useState<Place[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [status, setStatus] = useState<'idle' | 'empty' | 'failed'>('idle');
  const listId = useId();
  const skipNext = useRef(false);

  useEffect(() => {
    if (skipNext.current) {
      skipNext.current = false;
      return;
    }
    const q = query.trim();
    if (q.length < 3) {
      setPlaces([]);
      setStatus('idle');
      return;
    }
    const abort = new AbortController();
    const timer = setTimeout(() => {
      searchPlaces(q, abort.signal)
        .then((found) => {
          setPlaces(found);
          setActive(0);
          setOpen(true);
          setStatus(found.length ? 'idle' : 'empty');
        })
        .catch(() => {
          if (!abort.signal.aborted) setStatus('failed');
        });
    }, 280);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [query]);

  const pick = (place: Place) => {
    skipNext.current = true;
    setQuery(place.label);
    setOpen(false);
    onPick(place);
  };

  return (
    <div className="search">
      <input
        type="search"
        role="combobox"
        aria-expanded={open && places.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label="Search for a place"
        placeholder="City, address, mountain, lake"
        value={query}
        disabled={disabled}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((a) => Math.min(places.length - 1, a + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === 'Enter' && places[active]) {
            e.preventDefault();
            pick(places[active]);
          } else if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
      />
      {open && places.length > 0 && (
        <ul className="search-results" id={listId} role="listbox">
          {places.map((place, i) => (
            <li
              key={`${place.label}-${place.center.join(',')}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'is-active' : undefined}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(place);
              }}
            >
              <span className="search-name">{place.label}</span>
              {place.detail && <span className="search-detail">{place.detail}</span>}
            </li>
          ))}
        </ul>
      )}
      {status === 'empty' && <p className="note">No place found for that. Try a different spelling or a nearby town.</p>}
      {status === 'failed' && <p className="note">Search is not answering. You can still move the map by hand.</p>}
    </div>
  );
}

/** Best short name for whatever is at a coordinate, for naming the world. */
export async function nameOfPlace(lng: number, lat: number, signal: AbortSignal): Promise<string | null> {
  const res = await fetch(`https://photon.komoot.io/reverse?lang=en&lon=${lng.toFixed(5)}&lat=${lat.toFixed(5)}`, { signal });
  if (!res.ok) return null;
  const json = (await res.json()) as { features: { properties: { city?: string; name?: string; county?: string; state?: string } }[] };
  const p = json.features[0]?.properties;
  return p ? (p.city ?? p.name ?? p.county ?? p.state ?? null) : null;
}
