import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Crosshair,
  Loader2,
  MapPin,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Route,
  Star,
  Volume2,
} from 'lucide-react';
import type {
  AccessibilityFacility,
  FacilityCategory,
  GeocodeResult,
} from '../types';
import { AppShell } from '../components/layout/AppShell';
import { InteractiveMap } from '../components/map/InteractiveMap';
import { PlaceAutocompleteInput } from '../components/map/PlaceAutocompleteInput';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FieldLabel,
  Input,
  Select,
  Skeleton,
  Textarea,
} from '../components/ui/Primitives';
import { useAuth } from '../contexts/AuthContext';
import {
  useAccessibility,
  useAccessibilityConfig,
  useNotificationEngine,
} from '../contexts/AccessibilityContext';
import { api } from '../lib/api';
import {
  formatDistance,
  getPermissionIfGrantedLocation,
  haversineDistanceMeters,
  requestBrowserLocation,
} from '../lib/geo';
import { offlineDb } from '../lib/offlineDb';
import { speakText } from '../lib/speech';

const FACILITY_CATEGORIES: Array<{ value: FacilityCategory; label: string }> = [
  { value: 'HOSPITAL', label: 'Hospitals' },
  { value: 'PHARMACY', label: 'Pharmacies' },
  { value: 'ACCESSIBLE_RESTROOM', label: 'Accessible Toilets' },
  { value: 'PUBLIC_TOILET', label: 'Public Toilets' },
  { value: 'BUS_STOP', label: 'Bus Stops' },
  { value: 'RAILWAY_STATION', label: 'Railway Stations' },
  { value: 'COLLEGE', label: 'Colleges' },
  { value: 'RESTAURANT', label: 'Restaurants' },
  { value: 'EMERGENCY_SERVICE', label: 'Emergency Services' },
  { value: 'RAMP', label: 'Ramps' },
  { value: 'ELEVATOR', label: 'Elevators' },
  { value: 'WHEELCHAIR_ENTRANCE', label: 'Accessible Entrances' },
  { value: 'TRANSIT_STATION', label: 'Transit Stations' },
  { value: 'ACCESSIBLE_PARKING', label: 'Parking' },
  { value: 'PEDESTRIAN_CROSSING', label: 'Pedestrian Crossings' },
];

export function FacilitiesPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { isBlind, isNonSpeaking, preferences } = useAccessibility();
  const config = useAccessibilityConfig();
  const { notify } = useNotificationEngine();
  const queryClient = useQueryClient();
  const [askCardText, setAskCardText] = useState<string | null>(null);

  const [selectedCategory, setSelectedCategory] = useState<string>(
    searchParams.get('category') ?? 'ALL'
  );
  const [userCoords, setUserCoords] = useState<[number, number] | null>(null);
  const [areaLabel, setAreaLabel] = useState('');
  const [areaResults, setAreaResults] = useState<GeocodeResult[]>([]);
  const [osmFacilities, setOsmFacilities] = useState<AccessibilityFacility[]>([]);
  const [osmNote, setOsmNote] = useState<string | null>(null);
  const [osmLoading, setOsmLoading] = useState(false);
  const [osmError, setOsmError] = useState<string | null>(null);

  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<FacilityCategory>('RAMP');
  const [address, setAddress] = useState('');
  const [details, setDetails] = useState('');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');

  const loadOsmNearbyForCoords = useCallback(
    async (
      targetLat: number,
      targetLng: number,
      catFilter: string
    ) => {
      setOsmLoading(true);
      setOsmError(null);
      setOsmNote('Querying OpenStreetMap Overpass for nearby facilities...');
      try {
        const res = await api.facilities.osmNearby(
          targetLat,
          targetLng,
          2500,
          catFilter !== 'ALL' ? (catFilter as FacilityCategory) : undefined
        );
        setOsmFacilities(res.osmFacilities);
        if (!res.available) {
          setOsmError(
            res.message ||
              'OpenStreetMap Overpass API is temporarily unreachable right now.'
          );
          setOsmNote(null);
        } else {
          setOsmNote(
            res.osmFacilities.length > 0
              ? `Loaded ${res.osmFacilities.length} nearby OpenStreetMap place(s) within 2.5 km.`
              : 'No matching OpenStreetMap facilities found within 2.5 km for this category.'
          );
        }
      } catch (err) {
        setOsmError(
          err instanceof Error
            ? err.message
            : 'Unable to query nearby places right now.'
        );
        setOsmNote(null);
      } finally {
        setOsmLoading(false);
      }
    },
    []
  );

  const activateGps = useCallback(
    async (alreadyGrantedOnly = false) => {
      const res = alreadyGrantedOnly
        ? await getPermissionIfGrantedLocation()
        : await requestBrowserLocation();
      if (!res) return;
      if (res.state === 'GRANTED') {
        setUserCoords([res.coords.lat, res.coords.lng]);
        setLat(res.coords.lat.toFixed(5));
        setLng(res.coords.lng.toFixed(5));
        try {
          const rev = await api.routes.reverseGeocode(res.coords.lat, res.coords.lng);
          setAreaLabel(rev.label);
        } catch {
          setAreaLabel(
            `GPS (${res.coords.lat.toFixed(4)}, ${res.coords.lng.toFixed(4)})`
          );
        }
        void loadOsmNearbyForCoords(res.coords.lat, res.coords.lng, selectedCategory);
      } else if (res.state === 'DENIED' || res.state === 'UNAVAILABLE') {
        setOsmError(res.reason);
      }
    },
    [loadOsmNearbyForCoords, selectedCategory]
  );

  useEffect(() => {
    void activateGps(true);
  }, []);

  useEffect(() => {
    const paramCat = searchParams.get('category');
    if (paramCat) {
      setSelectedCategory(paramCat);
    }
  }, [searchParams]);

  const facilitiesQuery = useQuery({
    queryKey: ['facilities', selectedCategory],
    queryFn: async () => {
      try {
        const res = await api.facilities.list(
          selectedCategory !== 'ALL'
            ? { category: selectedCategory as FacilityCategory }
            : undefined
        );
        await offlineDb.cacheFacilities(res.facilities);
        return res.facilities;
      } catch {
        const cached = await offlineDb.getCachedFacilities();
        return selectedCategory !== 'ALL'
          ? cached.filter((f) => f.category === selectedCategory)
          : cached;
      }
    },
  });

  async function handleFetchOsmNearby() {
    if (!userCoords) {
      setOsmError(
        'Select your city/area above or tap "Use My GPS" first so we search near your actual location.'
      );
      return;
    }
    await loadOsmNearbyForCoords(userCoords[0], userCoords[1], selectedCategory);
  }

  async function handleCreateFacility(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    try {
      await api.facilities.create({
        name,
        category,
        address,
        latitude: Number(lat),
        longitude: Number(lng),
        details,
      });
      setShowAddForm(false);
      setName('');
      setAddress('');
      setDetails('');
      void queryClient.invalidateQueries({ queryKey: ['facilities'] });
      notify({
        title: 'Facility Submitted',
        message: `${name} was submitted for community verification.`,
        priority: 'LOW',
        category: 'SYSTEM',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to submit facility.';
      setSubmitError(msg);
      if (config.isBlind) {
        notify({ title: 'Submission Error', message: msg, priority: 'HIGH', category: 'SYSTEM' });
      }
    }
  }

  async function handleSubmitReview(facilityId: string) {
    if (!reviewComment.trim()) return;
    try {
      await api.facilities.addReview(facilityId, {
        rating: reviewRating,
        comment: reviewComment.trim(),
      });
      setReviewingId(null);
      setReviewComment('');
      void queryClient.invalidateQueries({ queryKey: ['facilities'] });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to post review.');
    }
  }

  const combinedFacilities = useMemo(() => {
    const merged = [
      ...osmFacilities.filter((o) =>
        selectedCategory === 'ALL' ? true : o.category === selectedCategory
      ),
      ...(facilitiesQuery.data ?? []),
    ];
    if (!userCoords) return merged;
    return merged
      .map((fac) => ({
        fac,
        distanceMeters: haversineDistanceMeters(
          userCoords[0],
          userCoords[1],
          fac.latitude,
          fac.longitude
        ),
      }))
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .map((entry) => entry.fac);
  }, [osmFacilities, facilitiesQuery.data, selectedCategory, userCoords]);

  return (
    <AppShell
      title="Nearby Accessible Places & Facilities"
      subtitle="Search hospitals, pharmacies, toilets, transit stops, colleges, restaurants, ramps & elevators near you."
    >
      <div className="space-y-6">
        <Card variant="elevated" data-navi-section="facilities-search" className="space-y-4">
          {/* Search Area or Use Current GPS */}
          <div className="grid md:grid-cols-12 gap-3 items-end pb-3 border-b border-[var(--border-subtle)]">
            <div className="md:col-span-8">
              <PlaceAutocompleteInput
                id="facilities-area-search"
                label="Search Area or City for Nearby Places"
                value={areaLabel}
                placeholder="Type your neighborhood, city (e.g. Mangalore), or tap Use My GPS"
                hasConfirmedSelection={Boolean(userCoords && areaLabel)}
                results={areaResults}
                onResultsChange={setAreaResults}
                onChangeText={(val) => {
                  setAreaLabel(val);
                  setUserCoords(null);
                  setAreaResults([]);
                }}
                onSelectPlace={(place) => {
                  setUserCoords([place.lat, place.lng]);
                  setLat(place.lat.toFixed(5));
                  setLng(place.lng.toFixed(5));
                  setAreaLabel(place.label);
                  setAreaResults([]);
                  void loadOsmNearbyForCoords(place.lat, place.lng, selectedCategory);
                }}
                listAriaLabel="Area suggestions for nearby places"
                searchButtonAriaLabel="Search area for nearby places"
                rightAdornment={
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void activateGps(false)}
                    aria-label="Use my GPS location for nearby places"
                  >
                    <Crosshair className="h-4 w-4 text-[#12BFA5]" aria-hidden="true" />
                    <span className="hidden sm:inline">Use My GPS</span>
                  </Button>
                }
              />
            </div>
            <div className="md:col-span-4 flex flex-wrap gap-2 justify-start md:justify-end">
              <Button
                size="md"
                variant="primary"
                onClick={handleFetchOsmNearby}
                disabled={osmLoading}
              >
                {osmLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                )}
                Find Nearby Places
              </Button>
              <Button
                size="md"
                variant="outline"
                onClick={() => setShowAddForm((v) => !v)}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add Place
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant={selectedCategory === 'ALL' ? 'primary' : 'outline'}
                onClick={() => setSelectedCategory('ALL')}
              >
                All Categories
              </Button>
              {FACILITY_CATEGORIES.map((cat) => (
                <Button
                  key={cat.value}
                  size="sm"
                  variant={selectedCategory === cat.value ? 'primary' : 'outline'}
                  onClick={() => {
                    setSelectedCategory(cat.value);
                    if (userCoords) {
                      void loadOsmNearbyForCoords(userCoords[0], userCoords[1], cat.value);
                    }
                  }}
                >
                  {cat.label}
                </Button>
              ))}
            </div>

            {(isBlind || preferences.voiceInstructions) && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const msg = combinedFacilities
                    .slice(0, 5)
                    .map((f) => {
                      const d = userCoords
                        ? formatDistance(
                            Math.round(
                              haversineDistanceMeters(
                                userCoords[0],
                                userCoords[1],
                                f.latitude,
                                f.longitude
                              )
                            )
                          )
                        : '';
                      return `${f.name}${d ? `, ${d} away` : ''} at ${f.address}. ${f.accessibilitySummary ?? f.details}`;
                    })
                    .join(' ');
                  speakText(msg || 'No facilities found in this category.', {
                    volume: preferences.alertVolume,
                    lang: preferences.preferredLanguage,
                  });
                }}
              >
                <Volume2 className="h-4 w-4" aria-hidden="true" />
                Speak List
              </Button>
            )}
          </div>

          {osmError && (
            <div
              role="alert"
              className="rounded-xl bg-red-500/12 border border-red-500/30 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300 flex flex-wrap items-center justify-between gap-2"
            >
              <span>{osmError}</span>
              {userCoords && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    void loadOsmNearbyForCoords(userCoords[0], userCoords[1], selectedCategory)
                  }
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Retry
                </Button>
              )}
            </div>
          )}

          {osmNote && (
            <p className="text-xs font-medium rounded-xl bg-[#25C9E8]/10 border border-[#25C9E8]/25 px-3 py-2 text-[var(--text-secondary)]">
              {osmNote}
            </p>
          )}

          {showAddForm && (
            <form
              onSubmit={handleCreateFacility}
              className="elevated-card rounded-2xl p-5 space-y-4 border border-[#3867FF]/30"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold tracking-tight">Submit Community Accessibility Facility</h2>
                <Badge tone="teal">Community Contribution</Badge>
              </div>
              {!user && (
                <p className="text-xs rounded-xl bg-amber-500/12 border border-amber-500/25 px-3 py-2 text-amber-700 dark:text-amber-300">
                  Please sign in first to submit a new facility to the community directory.
                </p>
              )}
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <FieldLabel htmlFor="fac-name">Facility Name</FieldLabel>
                  <Input
                    id="fac-name"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Central Library West Ramp"
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="fac-cat">Category</FieldLabel>
                  <Select
                    id="fac-cat"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as FacilityCategory)}
                  >
                    {FACILITY_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <div>
                  <FieldLabel htmlFor="fac-addr">Address</FieldLabel>
                  <Input
                    id="fac-addr"
                    required
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="100 Larkin St"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <FieldLabel htmlFor="fac-lat">Latitude</FieldLabel>
                    <Input
                      id="fac-lat"
                      value={lat}
                      onChange={(e) => setLat(e.target.value)}
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor="fac-lng">Longitude</FieldLabel>
                    <Input
                      id="fac-lng"
                      value={lng}
                      onChange={(e) => setLng(e.target.value)}
                    />
                  </div>
                </div>
              </div>
              <div>
                <FieldLabel htmlFor="fac-details">Accessibility Details</FieldLabel>
                <Textarea
                  id="fac-details"
                  rows={2}
                  required
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder="Describe door width, ramp slope, tactile cues, elevator availability..."
                />
              </div>
              {submitError && (
                <p className="text-xs text-red-600" role="alert">
                  {submitError}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setShowAddForm(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={!user}>
                  Submit Facility
                </Button>
              </div>
            </form>
          )}

          {!config.isBlind && (
            <InteractiveMap
              center={userCoords ?? [20, 0]}
              zoom={userCoords ? 14 : 2}
              userLocation={userCoords}
              facilities={combinedFacilities}
              onMapClick={(clickLat, clickLng) => {
                if (showAddForm) {
                  setLat(clickLat.toFixed(5));
                  setLng(clickLng.toFixed(5));
                } else {
                  setUserCoords([clickLat, clickLng]);
                  setAreaLabel(`Selected Area (${clickLat.toFixed(4)}, ${clickLng.toFixed(4)})`);
                  void loadOsmNearbyForCoords(clickLat, clickLng, selectedCategory);
                }
              }}
              heightClass="h-[340px]"
            />
          )}
        </Card>

        {facilitiesQuery.isLoading ? (
          <div data-navi-section="facilities-list" className="grid md:grid-cols-2 gap-4">
            <Skeleton className="h-44" />
            <Skeleton className="h-44" />
          </div>
        ) : combinedFacilities.length === 0 ? (
          <EmptyState
            icon={<MapPin className="h-6 w-6" />}
            title="No facilities match this filter"
            description="Switch categories above, tap Sync OSM Nearby, or add a verified accessible facility."
          />
        ) : (
        <div data-navi-section="facilities-list" className="grid md:grid-cols-2 gap-4">
          {combinedFacilities.map((fac) => {
            const distMeters = userCoords
              ? haversineDistanceMeters(
                  userCoords[0],
                  userCoords[1],
                  fac.latitude,
                  fac.longitude
                )
              : null;
            const accessStatus =
              fac.accessibilityStatus ??
              (fac.verificationStatus === 'VERIFIED' ? 'VERIFIED' : 'UNKNOWN');
            return (
            <Card key={fac.id} variant="elevated" className="space-y-3 hover:-translate-y-0.5 transition-all">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                    <Badge tone="blue">{fac.category.replace(/_/g, ' ')}</Badge>
                    <Badge
                      tone={
                        accessStatus === 'VERIFIED'
                          ? 'teal'
                          : accessStatus === 'ESTIMATED'
                            ? 'orange'
                            : 'slate'
                      }
                    >
                      {accessStatus === 'VERIFIED'
                        ? 'Accessibility Verified'
                        : accessStatus === 'ESTIMATED'
                          ? 'Partial Access Data'
                          : 'Accessibility Unknown'} &bull; {fac.source}
                    </Badge>
                    {distMeters !== null && (
                      <Badge tone="purple">{formatDistance(distMeters)}</Badge>
                    )}
                  </div>
                  <h3 className="text-base font-bold tracking-tight">{fac.name}</h3>
                  <p className="text-xs text-[var(--text-secondary)] flex items-center gap-1 mt-0.5">
                    <MapPin className="h-3.5 w-3.5 text-[#3867FF] shrink-0" aria-hidden="true" />
                    {fac.address}
                  </p>
                </div>

                <div className="flex gap-1.5">
                  {isNonSpeaking && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setAskCardText(
                          `Excuse me, I cannot speak. Please help me reach ${fac.name} (${fac.address}).`
                        )
                      }
                    >
                      <MessageSquare className="h-4 w-4 text-[#12BFA5]" aria-hidden="true" />
                      Ask
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() =>
                      navigate(
                        `/routes?destLat=${fac.latitude}&destLng=${fac.longitude}&destLabel=${encodeURIComponent(fac.name)}`
                      )
                    }
                  >
                    <Route className="h-4 w-4" aria-hidden="true" />
                    Route
                  </Button>
                </div>
              </div>

              <p className="text-sm text-[var(--text-secondary)]">{fac.details}</p>

              {/* Reviews */}
              {fac.reviews.length > 0 && (
                <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2">
                  <p className="text-xs font-bold">Community Reviews ({fac.reviews.length})</p>
                  {fac.reviews.slice(0, 2).map((rev) => (
                    <div key={rev.id} className="elevated-card rounded-xl p-2.5 text-xs">
                      <span className="font-semibold">{rev.authorName}</span> &bull;{' '}
                      <span className="text-[#FF9B54] font-bold">{rev.rating}/5 ★</span>: {rev.comment}
                    </div>
                  ))}
                </div>
              )}

              {!fac.id.startsWith('osm-') && (
                <div>
                  {reviewingId === fac.id ? (
                    <div className="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
                      <div className="flex items-center gap-2">
                        <Select
                          value={reviewRating}
                          onChange={(e) => setReviewRating(Number(e.target.value))}
                          className="w-28"
                        >
                          <option value={5}>5 Stars</option>
                          <option value={4}>4 Stars</option>
                          <option value={3}>3 Stars</option>
                          <option value={2}>2 Stars</option>
                          <option value={1}>1 Star</option>
                        </Select>
                        <Input
                          value={reviewComment}
                          onChange={(e) => setReviewComment(e.target.value)}
                          placeholder="Share accessibility feedback..."
                        />
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="outline" onClick={() => setReviewingId(null)}>
                          Cancel
                        </Button>
                        <Button
                          size="sm"
                          disabled={!user}
                          onClick={() => handleSubmitReview(fac.id)}
                        >
                          Post Review
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setReviewingId(fac.id)}
                    >
                      <Star className="h-4 w-4 text-[#FF9B54]" aria-hidden="true" />
                      Write Review
                    </Button>
                  )}
                </div>
              )}
            </Card>
            );
          })}
        </div>
        )}

        {askCardText && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 hero-mesh-bg text-white p-6 flex flex-col items-center justify-center text-center gap-6"
          >
            <Badge tone="cyan">Helper Request Card</Badge>
            <p className="text-3xl sm:text-5xl font-extrabold max-w-3xl leading-tight">{askCardText}</p>
            <div className="flex gap-3">
              <Button size="lg" onClick={() => speakText(askCardText)}>
                Speak Aloud
              </Button>
              <Button
                size="lg"
                variant="outline"
                className="bg-white/10 text-white border-white/25 hover:bg-white/20"
                onClick={() => setAskCardText(null)}
              >
                Close
              </Button>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
