import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, MapPin, RotateCcw, Search, AlertTriangle } from 'lucide-react';
import type { GeocodeResult } from '../../types';
import { api } from '../../lib/api';
import { Button, FieldLabel, Input } from '../ui/Primitives';

interface PlaceAutocompleteInputProps {
  id: string;
  label: string;
  value: string;
  placeholder: string;
  onChangeText: (nextText: string) => void;
  onSelectPlace: (place: GeocodeResult) => void;
  results: GeocodeResult[];
  onResultsChange: (nextResults: GeocodeResult[]) => void;
  hasConfirmedSelection: boolean;
  biasCoords?: { lat: number; lng: number } | null;
  onPickOnMap?: () => void;
  listAriaLabel: string;
  searchButtonAriaLabel: string;
  rightAdornment?: React.ReactNode;
  onAnnouncement?: (message: string) => void;
}

export function PlaceAutocompleteInput({
  id,
  label,
  value,
  placeholder,
  onChangeText,
  onSelectPlace,
  results,
  onResultsChange,
  hasConfirmedSelection,
  biasCoords,
  onPickOnMap,
  listAriaLabel,
  searchButtonAriaLabel,
  rightAdornment,
  onAnnouncement,
}: PlaceAutocompleteInputProps) {
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [approxNotice, setApproxNotice] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const requestSeqRef = useRef(0);

  const runSearch = useCallback(
    async (rawQuery: string, isManual = false): Promise<GeocodeResult[]> => {
      const clean = rawQuery.trim();
      if (clean.length < 2) {
        onResultsChange([]);
        setSearchError(null);
        setApproxNotice(null);
        return [];
      }

      const seq = ++requestSeqRef.current;
      setSearching(true);
      setSearchError(null);
      setApproxNotice(null);

      try {
        const res = await api.routes.geocode(clean, {
          lat: biasCoords?.lat,
          lng: biasCoords?.lng,
          limit: 8,
        });
        if (seq !== requestSeqRef.current) return [];

        onResultsChange(res.results);
        setActiveIndex(-1);

        if (res.results.length === 0) {
          const notFoundMsg =
            res.message ||
            `"${clean}" could not be found. Check spelling, add a city or landmark, or choose a location on the map.`;
          setSearchError(notFoundMsg);
          if (isManual) onAnnouncement?.(notFoundMsg);
        } else if (res.approximateSuggestionsOnly) {
          const approxMsg =
            res.message ||
            `Exact match for "${clean}" was not verified. Select one of these related suggestions or pick on the map.`;
          setApproxNotice(approxMsg);
          if (isManual) onAnnouncement?.(approxMsg);
        } else if (isManual) {
          onAnnouncement?.(
            `Found ${res.results.length} matching place(s). Top match: ${res.results[0].label}.`
          );
        }
        return res.results;
      } catch (err) {
        if (seq !== requestSeqRef.current) return [];
        const msg =
          err instanceof Error
            ? err.message
            : 'Location search failed due to a network error. Please retry or pick on the map.';
        onResultsChange([]);
        setSearchError(msg);
        if (isManual) onAnnouncement?.(msg);
        return [];
      } finally {
        if (seq === requestSeqRef.current) {
          setSearching(false);
        }
      }
    },
    [biasCoords?.lat, biasCoords?.lng, onAnnouncement, onResultsChange]
  );

  // Debounced live autocomplete while typing unconfirmed text
  useEffect(() => {
    if (hasConfirmedSelection) return;
    const clean = value.trim();
    if (clean.length < 3) {
      return;
    }
    const timer = window.setTimeout(() => {
      void runSearch(clean, false);
    }, 380);
    return () => window.clearTimeout(timer);
  }, [value, hasConfirmedSelection, runSearch]);

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (results.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((idx) => (idx + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((idx) => (idx <= 0 ? results.length - 1 : idx - 1));
    } else if (e.key === 'Enter' && activeIndex >= 0 && results[activeIndex]) {
      e.preventDefault();
      onSelectPlace(results[activeIndex]);
      setApproxNotice(null);
      setSearchError(null);
      setActiveIndex(-1);
    } else if (e.key === 'Escape') {
      onResultsChange([]);
      setActiveIndex(-1);
    }
  }

  const listboxId = `${id}-listbox`;

  return (
    <div className="space-y-2">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Input
            id={id}
            value={value}
            onChange={(e) => {
              setSearchError(null);
              setApproxNotice(null);
              onChangeText(e.target.value);
            }}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={results.length > 0}
            aria-controls={results.length > 0 ? listboxId : undefined}
            aria-activedescendant={
              activeIndex >= 0 ? `${id}-opt-${activeIndex}` : undefined
            }
          />
          {searching && (
            <Loader2
              className="h-4 w-4 animate-spin text-[#3867FF] absolute right-3 top-3.5"
              aria-label="Searching OpenStreetMap places"
            />
          )}
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => void runSearch(value, true)}
          disabled={searching || value.trim().length < 2}
          aria-label={searchButtonAriaLabel}
        >
          <Search className="h-4 w-4" aria-hidden="true" />
        </Button>
        {rightAdornment}
      </div>

      {approxNotice && (
        <div
          role="status"
          className="rounded-xl bg-amber-500/12 border border-amber-500/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{approxNotice}</span>
        </div>
      )}

      {searchError && (
        <div
          role="alert"
          className="rounded-xl bg-red-500/12 border border-red-500/30 px-3 py-2.5 text-xs text-red-700 dark:text-red-300 space-y-2"
        >
          <p className="font-medium">{searchError}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void runSearch(value, true)}
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry Search
            </Button>
            {onPickOnMap && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onPickOnMap}
              >
                <MapPin className="h-3.5 w-3.5 text-[#3867FF]" aria-hidden="true" />
                Choose on Map
              </Button>
            )}
          </div>
        </div>
      )}

      {results.length > 0 && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label={listAriaLabel}
          className="elevated-card rounded-xl p-1.5 space-y-1 max-h-56 overflow-y-auto border border-[#3867FF]/30 shadow-md"
        >
          {results.map((r, i) => {
            const title = r.name ?? r.label.split(',')[0];
            const sub = r.address && r.address !== title ? r.address : r.label;
            return (
              <li
                key={`${r.lat}-${r.lng}-${i}`}
                id={`${id}-opt-${i}`}
                role="option"
                aria-selected={i === activeIndex}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectPlace(r);
                    setApproxNotice(null);
                    setSearchError(null);
                    setActiveIndex(-1);
                  }}
                  className={`w-full text-left text-xs p-2.5 rounded-lg transition-colors cursor-pointer flex items-start justify-between gap-2 ${
                    i === activeIndex
                      ? 'bg-[#3867FF]/18 text-[var(--text-primary)]'
                      : 'hover:bg-[#3867FF]/10'
                  }`}
                >
                  <div className="min-w-0">
                    <span className="font-bold block truncate text-[var(--text-primary)]">
                      {title}
                    </span>
                    <span className="block text-[11px] text-[var(--text-secondary)] truncate">
                      {sub}
                    </span>
                    <span className="block text-[10px] text-[var(--text-secondary)] opacity-80 mt-0.5">
                      {r.lat.toFixed(4)}, {r.lng.toFixed(4)}
                    </span>
                  </div>
                  <span className="shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-bold uppercase text-[#3867FF]">
                    {r.isApproximateSuggestion ? 'Suggested' : r.type}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
