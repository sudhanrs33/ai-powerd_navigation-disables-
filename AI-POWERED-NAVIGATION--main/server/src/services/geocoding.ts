import { env } from '../config/env.js';
import {
  AccessibilityFacility,
  GeocodeResult,
  ReverseGeocodeResult,
} from '../types/domain.js';
import { haversineDistanceMeters } from '../utils/geo.js';

export type FetchLike = typeof fetch;

export interface SearchPlacesResponse {
  results: GeocodeResult[];
  source:
    | 'NOMINATIM_OSM'
    | 'PHOTON_OSM'
    | 'SUGGESTION_RECOVERY'
    | 'LOCAL_FALLBACK'
    | 'NONE';
  providerStatus: 'OK' | 'DEGRADED' | 'RATE_LIMITED' | 'UNAVAILABLE';
  approximateSuggestionsOnly: boolean;
  message?: string;
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
const REVERSE_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 300;

const searchCache = new Map<string, CacheEntry<SearchPlacesResponse>>();
const reverseCache = new Map<string, CacheEntry<ReverseGeocodeResult>>();

function setCacheEntry<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
  ttlMs: number
): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey) cache.delete(oldestKey);
  }
  cache.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });
}

function getCacheEntry<T>(cache: Map<string, CacheEntry<T>>, key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

export function clearGeocodingCaches(): void {
  searchCache.clear();
  reverseCache.clear();
}

const OSM_HEADERS = {
  'User-Agent': 'NaviGuideAI/1.0 (https://ai-powered-navigation.vercel.app)',
  Accept: 'application/json',
  'Accept-Language': 'en',
};

interface NominatimItem {
  display_name?: string;
  name?: string;
  namedetails?: Record<string, string>;
  lat?: string;
  lon?: string;
  type?: string;
  class?: string;
  address?: Record<string, string>;
}

interface PhotonFeature {
  geometry?: {
    coordinates?: [number, number]; // [lng, lat]
  };
  properties?: {
    name?: string;
    housenumber?: string;
    street?: string;
    suburb?: string;
    district?: string;
    locality?: string;
    city?: string;
    county?: string;
    state?: string;
    country?: string;
    osm_value?: string;
    osm_key?: string;
  };
}

function formatNominatimAddress(item: NominatimItem): {
  name: string;
  address: string;
  label: string;
} {
  const display = (item.display_name ?? '').trim();
  const displayParts = display
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const rawName =
    item.namedetails?.['name:en'] ||
    item.namedetails?.name ||
    item.name ||
    displayParts[0] ||
    'Selected Place';
  const addr = item.address ?? {};
  const structuredParts = [
    [addr.house_number, addr.road].filter(Boolean).join(' '),
    addr.neighbourhood || addr.suburb || addr.quarter,
    addr.city || addr.town || addr.village || addr.county,
    addr.state,
    addr.country,
  ]
    .map((s) => s?.trim())
    .filter((s): s is string => Boolean(s));

  const fallbackAddr = displayParts.slice(1).join(', ');
  const address =
    structuredParts.length > 0 ? structuredParts.join(', ') : fallbackAddr || display;
  const label = display || (address ? `${rawName}, ${address}` : rawName);
  return { name: rawName, address, label };
}

function formatPhotonFeature(f: PhotonFeature): GeocodeResult | null {
  const coords = f.geometry?.coordinates;
  if (!coords || coords.length < 2) return null;
  const lng = Number(coords[0]);
  const lat = Number(coords[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const p = f.properties ?? {};
  const streetPart = [p.housenumber, p.street].filter(Boolean).join(' ').trim();
  const name =
    p.name?.trim() ||
    streetPart ||
    p.locality?.trim() ||
    p.city?.trim() ||
    p.district?.trim() ||
    'Place';
  const addrParts = [
    streetPart && streetPart !== name ? streetPart : undefined,
    p.suburb || p.district || p.locality,
    p.city || p.county,
    p.state,
    p.country,
  ]
    .map((s) => s?.trim())
    .filter((s, i, arr): s is string => Boolean(s) && s !== name && arr.indexOf(s) === i);

  const address = addrParts.join(', ');
  const label = address ? `${name}, ${address}` : name;
  return {
    label,
    name,
    address: address || label,
    lat,
    lng,
    type: p.osm_value || p.osm_key || 'place',
    source: 'PHOTON_OSM',
  };
}

function deduplicateResults(
  items: GeocodeResult[],
  biasLat?: number,
  biasLng?: number,
  limit = 8
): GeocodeResult[] {
  const deduped: GeocodeResult[] = [];
  for (const item of items) {
    if (!Number.isFinite(item.lat) || !Number.isFinite(item.lng)) continue;
    const duplicate = deduped.some((existing) => {
      const dist = haversineDistanceMeters(existing.lat, existing.lng, item.lat, item.lng);
      const samePrefix =
        (existing.name ?? existing.label).toLowerCase().slice(0, 12) ===
        (item.name ?? item.label).toLowerCase().slice(0, 12);
      return dist < 75 && samePrefix;
    });
    if (!duplicate) deduped.push(item);
  }

  if (
    biasLat !== undefined &&
    biasLng !== undefined &&
    Number.isFinite(biasLat) &&
    Number.isFinite(biasLng)
  ) {
    deduped.sort((a, b) => {
      const approxDiff =
        Number(Boolean(a.isApproximateSuggestion)) -
        Number(Boolean(b.isApproximateSuggestion));
      if (approxDiff !== 0) return approxDiff;
      const distA = haversineDistanceMeters(biasLat, biasLng, a.lat, a.lng);
      const distB = haversineDistanceMeters(biasLat, biasLng, b.lat, b.lng);
      // Light proximity nudge only within regional bounds (<50km), otherwise keep relevance order
      const scoreA = distA < 50_000 ? distA / 50_000 : 1;
      const scoreB = distB < 50_000 ? distB / 50_000 : 1;
      return scoreA - scoreB;
    });
  }

  return deduped.slice(0, limit);
}

async function queryNominatim(
  query: string,
  limit: number,
  fetchFn: FetchLike
): Promise<{ ok: boolean; rateLimited: boolean; items: GeocodeResult[] }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7500);
  try {
    const url = `${env.nominatimBaseUrl}/search?format=jsonv2&addressdetails=1&namedetails=1&dedupe=1&limit=${limit}&q=${encodeURIComponent(
      query
    )}`;
    const resp = await fetchFn(url, {
      headers: OSM_HEADERS,
      signal: controller.signal,
    });
    if (resp.status === 429) {
      return { ok: false, rateLimited: true, items: [] };
    }
    if (!resp.ok) {
      return { ok: false, rateLimited: false, items: [] };
    }
    const raw = (await resp.json()) as NominatimItem[];
    if (!Array.isArray(raw)) {
      return { ok: false, rateLimited: false, items: [] };
    }
    const items: GeocodeResult[] = raw
      .map((item) => {
        const lat = Number(item.lat);
        const lng = Number(item.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        const formatted = formatNominatimAddress(item);
        return {
          label: formatted.label,
          name: formatted.name,
          address: formatted.address,
          lat,
          lng,
          type: item.type ?? item.class ?? 'place',
          source: 'NOMINATIM_OSM' as const,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    return { ok: true, rateLimited: false, items };
  } catch {
    return { ok: false, rateLimited: false, items: [] };
  } finally {
    clearTimeout(timer);
  }
}

async function queryPhoton(
  query: string,
  limit: number,
  biasLat?: number,
  biasLng?: number,
  fetchFn: FetchLike = fetch
): Promise<{ ok: boolean; rateLimited: boolean; items: GeocodeResult[] }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const biasQs =
      biasLat !== undefined &&
      biasLng !== undefined &&
      Number.isFinite(biasLat) &&
      Number.isFinite(biasLng)
        ? `&lat=${biasLat}&lon=${biasLng}`
        : '';
    const url = `${env.photonBaseUrl}/api/?q=${encodeURIComponent(query)}&limit=${limit}&lang=en${biasQs}`;
    const resp = await fetchFn(url, {
      headers: OSM_HEADERS,
      signal: controller.signal,
    });
    if (resp.status === 429) {
      return { ok: false, rateLimited: true, items: [] };
    }
    if (!resp.ok) {
      return { ok: false, rateLimited: false, items: [] };
    }
    const raw = (await resp.json()) as { features?: PhotonFeature[] };
    const features = Array.isArray(raw.features) ? raw.features : [];
    const items = features
      .map(formatPhotonFeature)
      .filter((x): x is GeocodeResult => x !== null);
    return { ok: true, rateLimited: false, items };
  } catch {
    return { ok: false, rateLimited: false, items: [] };
  } finally {
    clearTimeout(timer);
  }
}

function buildRelaxedTokens(query: string): string[] {
  const stopWords = new Set(['near', 'the', 'and', 'road', 'street', 'in', 'at', 'to', 'of']);
  const tokens = query
    .split(/[\s,/-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !stopWords.has(t.toLowerCase()));

  const candidates: string[] = [];
  if (tokens.length >= 2) {
    // Most specific locality is often the last token (e.g. "Mangalore" in "Etopia Mangalore")
    candidates.push(tokens[tokens.length - 1]);
    // Also try removing one token or first token so partial venue names can match nearby
    candidates.push(tokens[0]);
  } else if (tokens.length === 1 && tokens[0].length >= 5) {
    // Prefix relaxation for mild spelling errors (e.g., "manglor" -> "manglo")
    candidates.push(tokens[0].slice(0, -1));
    if (tokens[0].length >= 7) {
      candidates.push(tokens[0].slice(0, -2));
    }
  }
  return [...new Set(candidates)];
}

export async function searchPlaces(params: {
  query: string;
  biasLat?: number;
  biasLng?: number;
  limit?: number;
  facilities?: AccessibilityFacility[];
  fetchFn?: FetchLike;
}): Promise<SearchPlacesResponse> {
  const clean = params.query.trim();
  const limit = Math.max(1, Math.min(10, params.limit ?? 8));
  const fetchFn = params.fetchFn ?? fetch;

  if (clean.length < 2) {
    return {
      results: [],
      source: 'NONE',
      providerStatus: 'OK',
      approximateSuggestionsOnly: false,
    };
  }

  const cacheKey = `${clean.toLowerCase()}::${
    params.biasLat !== undefined ? params.biasLat.toFixed(2) : 'x'
  },${params.biasLng !== undefined ? params.biasLng.toFixed(2) : 'y'}::${limit}`;

  if (!params.fetchFn) {
    const cached = getCacheEntry(searchCache, cacheKey);
    if (cached) return cached;
  }

  // Query Nominatim primary + Photon fallback/supplement
  const nomRes = await queryNominatim(clean, limit, fetchFn);
  let photonRes: { ok: boolean; rateLimited: boolean; items: GeocodeResult[] } = {
    ok: false,
    rateLimited: false,
    items: [],
  };

  if (!nomRes.ok || nomRes.items.length < 3) {
    photonRes = await queryPhoton(
      clean,
      limit,
      params.biasLat,
      params.biasLng,
      fetchFn
    );
  }

  const directCombined = deduplicateResults(
    [...nomRes.items, ...photonRes.items],
    params.biasLat,
    params.biasLng,
    limit
  );

  // Also append matching local verified community facilities if their name/address explicitly matches
  const lower = clean.toLowerCase();
  const localMatches: GeocodeResult[] = (params.facilities ?? [])
    .filter(
      (f) =>
        f.name.toLowerCase().includes(lower) ||
        f.address.toLowerCase().includes(lower)
    )
    .slice(0, 4)
    .map((f) => ({
      label: `${f.name} — ${f.address}`,
      name: f.name,
      address: f.address,
      lat: f.latitude,
      lng: f.longitude,
      type: f.category.toLowerCase(),
      source: 'LOCAL_DIRECTORY',
    }));

  if (directCombined.length > 0) {
    const finalResults = deduplicateResults(
      [...directCombined, ...localMatches],
      params.biasLat,
      params.biasLng,
      limit
    );
    const response: SearchPlacesResponse = {
      results: finalResults,
      source: nomRes.items.length > 0 ? 'NOMINATIM_OSM' : 'PHOTON_OSM',
      providerStatus: nomRes.ok || photonRes.ok ? 'OK' : 'DEGRADED',
      approximateSuggestionsOnly: false,
    };
    if (!params.fetchFn) setCacheEntry(searchCache, cacheKey, response, SEARCH_CACHE_TTL_MS);
    return response;
  }

  if (localMatches.length > 0) {
    const response: SearchPlacesResponse = {
      results: localMatches,
      source: 'LOCAL_FALLBACK',
      providerStatus: nomRes.ok || photonRes.ok ? 'OK' : 'DEGRADED',
      approximateSuggestionsOnly: false,
    };
    if (!params.fetchFn) setCacheEntry(searchCache, cacheKey, response, SEARCH_CACHE_TTL_MS);
    return response;
  }

  // If providers worked cleanly (at least one responded OK) with 0 exact results, try relaxed suggestions
  const anyProviderHealthy = nomRes.ok || photonRes.ok;
  if (anyProviderHealthy) {
    const relaxedTokens = buildRelaxedTokens(clean);
    const recovered: GeocodeResult[] = [];
    for (const token of relaxedTokens.slice(0, 2)) {
      const nTry = await queryNominatim(token, 4, fetchFn);
      for (const item of nTry.items) {
        recovered.push({ ...item, isApproximateSuggestion: true });
      }
      if (!nTry.ok || nTry.items.length < 3) {
        const pTry = await queryPhoton(token, 4, params.biasLat, params.biasLng, fetchFn);
        for (const item of pTry.items) {
          recovered.push({ ...item, isApproximateSuggestion: true });
        }
      }
    }

    const uniqueRecovered = deduplicateResults(
      recovered,
      params.biasLat,
      params.biasLng,
      limit
    );

    if (uniqueRecovered.length > 0) {
      const response: SearchPlacesResponse = {
        results: uniqueRecovered,
        source: 'SUGGESTION_RECOVERY',
        providerStatus: 'OK',
        approximateSuggestionsOnly: true,
        message: `Exact location "${clean}" could not be verified. Select one of these related suggestions or choose directly on the map.`,
      };
      if (!params.fetchFn) setCacheEntry(searchCache, cacheKey, response, SEARCH_CACHE_TTL_MS);
      return response;
    }

    const emptyResponse: SearchPlacesResponse = {
      results: [],
      source: 'NONE',
      providerStatus: 'OK',
      approximateSuggestionsOnly: false,
      message: `No matching location found for "${clean}". Check the spelling, add a city name, or click on the map.`,
    };
    if (!params.fetchFn) setCacheEntry(searchCache, cacheKey, emptyResponse, SEARCH_CACHE_TTL_MS);
    return emptyResponse;
  }

  // Both providers failed (rate limit or network outage)
  const isRateLimited = nomRes.rateLimited || photonRes.rateLimited;
  return {
    results: [],
    source: 'NONE',
    providerStatus: isRateLimited ? 'RATE_LIMITED' : 'UNAVAILABLE',
    approximateSuggestionsOnly: false,
    message: isRateLimited
      ? 'Location search is temporarily rate-limited by OpenStreetMap. Please wait a moment and tap Retry, or choose on the map.'
      : 'Unable to reach OpenStreetMap location search right now. Check your connection and tap Retry, or pick a point on the map.',
  };
}

export async function reverseGeocodeCoords(params: {
  lat: number;
  lng: number;
  fetchFn?: FetchLike;
}): Promise<ReverseGeocodeResult> {
  const { lat, lng } = params;
  const fetchFn = params.fetchFn ?? fetch;
  const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;

  if (!params.fetchFn) {
    const cached = getCacheEntry(reverseCache, cacheKey);
    if (cached) return cached;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const url = `${env.nominatimBaseUrl}/reverse?format=jsonv2&lat=${lat}&lon=${lng}&addressdetails=1&zoom=18`;
    const resp = await fetchFn(url, {
      headers: OSM_HEADERS,
      signal: controller.signal,
    });
    if (resp.ok) {
      const item = (await resp.json()) as NominatimItem & { error?: string };
      if (!item.error && (item.display_name || item.address)) {
        const formatted = formatNominatimAddress(item);
        const result: ReverseGeocodeResult = {
          label: formatted.label,
          name: formatted.name,
          address: formatted.address,
          lat,
          lng,
          source: 'NOMINATIM_OSM',
        };
        if (!params.fetchFn) {
          setCacheEntry(reverseCache, cacheKey, result, REVERSE_CACHE_TTL_MS);
        }
        return result;
      }
    }
  } catch {
    // try Photon reverse fallback below
  } finally {
    clearTimeout(timer);
  }

  const photonCtrl = new AbortController();
  const photonTimer = setTimeout(() => photonCtrl.abort(), 5000);
  try {
    const resp = await fetchFn(`${env.photonBaseUrl}/reverse?lon=${lng}&lat=${lat}`, {
      headers: OSM_HEADERS,
      signal: photonCtrl.signal,
    });
    if (resp.ok) {
      const json = (await resp.json()) as { features?: PhotonFeature[] };
      const first = json.features?.[0] ? formatPhotonFeature(json.features[0]) : null;
      if (first) {
        const result: ReverseGeocodeResult = {
          label: first.label,
          name: first.name ?? first.label,
          address: first.address ?? first.label,
          lat,
          lng,
          source: 'NOMINATIM_OSM',
        };
        if (!params.fetchFn) {
          setCacheEntry(reverseCache, cacheKey, result, REVERSE_CACHE_TTL_MS);
        }
        return result;
      }
    }
  } catch {
    // honest coordinate fallback below
  } finally {
    clearTimeout(photonTimer);
  }

  const coordLabel = `GPS Location (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
  return {
    label: coordLabel,
    name: coordLabel,
    address: 'Human-readable street address unavailable right now',
    lat,
    lng,
    source: 'COORDINATE_FALLBACK',
  };
}
