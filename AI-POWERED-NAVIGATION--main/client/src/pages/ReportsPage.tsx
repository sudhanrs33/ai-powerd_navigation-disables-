import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Camera,
  CheckCircle2,
  Crosshair,
  RefreshCw,
  Send,
} from 'lucide-react';
import type { ReportCategory, VerificationStatus } from '../types';
import { AppShell } from '../components/layout/AppShell';
import { InteractiveMap } from '../components/map/InteractiveMap';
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
import {
  useAccessibilityConfig,
  useNotificationEngine,
} from '../contexts/AccessibilityContext';
import { useNetwork } from '../contexts/NetworkContext';
import { api } from '../lib/api';
import { getPermissionIfGrantedLocation, requestBrowserLocation } from '../lib/geo';
import { offlineDb } from '../lib/offlineDb';

const REPORT_CATEGORIES: Array<{ value: ReportCategory; label: string }> = [
  { value: 'BLOCKED_PATHWAY', label: 'Blocked Pathway' },
  { value: 'BROKEN_RAMP', label: 'Broken Ramp' },
  { value: 'MISSING_FACILITY', label: 'Missing Accessibility Facility' },
  { value: 'CONSTRUCTION_BARRIER', label: 'Construction Barrier' },
  { value: 'DAMAGED_FOOTPATH', label: 'Damaged Footpath' },
  { value: 'UNSAFE_CROSSING', label: 'Unsafe Crossing' },
  { value: 'NON_FUNCTIONAL_ELEVATOR', label: 'Non-Functional Elevator' },
];

export function ReportsPage() {
  const config = useAccessibilityConfig();
  const { notify } = useNotificationEngine();
  const { isOnline, pendingReportsCount, refreshPendingCount, syncPendingReports } =
    useNetwork();
  const queryClient = useQueryClient();

  const [category, setCategory] = useState<ReportCategory>('BLOCKED_PATHWAY');
  const [description, setDescription] = useState('');
  const [address, setAddress] = useState('');
  const [lat, setLat] = useState('37.7785');
  const [lng, setLng] = useState('-122.4175');
  const [photo, setPhoto] = useState<
    { mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; dataUrl: string } | undefined
  >(undefined);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const reportsQuery = useQuery({
    queryKey: ['reports', statusFilter],
    queryFn: () =>
      api.reports.list(
        statusFilter !== 'ALL' ? (statusFilter as VerificationStatus) : undefined
      ),
  });

  useEffect(() => {
    void getPermissionIfGrantedLocation().then((res) => {
      if (res && res.state === 'GRANTED') {
        setLat(res.coords.lat.toFixed(5));
        setLng(res.coords.lng.toFixed(5));
      }
    });
  }, []);

  async function detectGps() {
    const res = await requestBrowserLocation();
    if (res.state === 'GRANTED') {
      setLat(res.coords.lat.toFixed(5));
      setLng(res.coords.lng.toFixed(5));
    }
  }

  function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    setError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Only JPEG, PNG, or WebP images are supported.');
      return;
    }
    if (file.size > 1_800_000) {
      setError('Image must be smaller than 1.8 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setPhoto({
        mimeType: file.type as 'image/jpeg' | 'image/png' | 'image/webp',
        dataUrl: String(reader.result),
      });
    };
    reader.readAsDataURL(file);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setFeedback(null);

    if (description.trim().length < 5) {
      setError('Please describe the barrier (at least 5 characters).');
      return;
    }

    const payload = {
      category,
      description: description.trim(),
      latitude: Number(lat),
      longitude: Number(lng),
      address: address.trim(),
      photo,
    };

    setSubmitting(true);
    try {
      if (!isOnline) {
        await offlineDb.queueReport(payload);
        await refreshPendingCount();
        const msg =
          'Offline mode: Your report was saved locally and will sync automatically when connectivity returns.';
        setFeedback(msg);
        notify({ title: 'Report Saved Offline', message: msg, priority: 'MEDIUM', category: 'SYSTEM' });
      } else {
        await api.reports.create(payload);
        const msg = 'Report submitted with Pending status for verification.';
        setFeedback(msg);
        notify({ title: 'Barrier Report Submitted', message: msg, priority: 'LOW', category: 'SYSTEM' });
        void queryClient.invalidateQueries({ queryKey: ['reports'] });
      }
      setDescription('');
      setAddress('');
      setPhoto(undefined);
    } catch {
      await offlineDb.queueReport(payload);
      await refreshPendingCount();
      setFeedback(
        'Server unreachable. Report queued locally in IndexedDB and will sync when online.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AppShell
      title="Community Accessibility Reports"
      subtitle="Report barriers, broken ramps, or out-of-service elevators—works online or offline."
    >
      <div className="space-y-6">
        {pendingReportsCount > 0 && (
          <Card variant="elevated" className="flex flex-wrap items-center justify-between gap-3 border-[#FF9B54]/45 bg-[#FF9B54]/10">
            <p className="text-sm font-medium">
              {pendingReportsCount} report(s) queued offline in IndexedDB.
            </p>
            <Button
              size="sm"
              disabled={!isOnline}
              onClick={async () => {
                const count = await syncPendingReports();
                if (count > 0) {
                  void queryClient.invalidateQueries({ queryKey: ['reports'] });
                }
              }}
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Sync Now
            </Button>
          </Card>
        )}

        <div className="grid lg:grid-cols-12 gap-6">
          <Card variant="elevated" className="lg:col-span-5 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
              <h2 className="text-lg font-bold tracking-tight">Submit Accessibility Report</h2>
              <Badge tone="orange">Community Alert</Badge>
            </div>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <FieldLabel htmlFor="rep-cat">Barrier Category</FieldLabel>
                <Select
                  id="rep-cat"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ReportCategory)}
                >
                  {REPORT_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <FieldLabel htmlFor="rep-desc">Description</FieldLabel>
                <Textarea
                  id="rep-desc"
                  rows={3}
                  required
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe the barrier, curb height, blocked width, or elevator outage..."
                />
              </div>

              <div>
                <FieldLabel htmlFor="rep-addr" hint="Optional">
                  Street / Landmark
                </FieldLabel>
                <Input
                  id="rep-addr"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="e.g. Market St & 8th St"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <FieldLabel htmlFor="rep-lat">Latitude</FieldLabel>
                  <Input id="rep-lat" value={lat} onChange={(e) => setLat(e.target.value)} />
                </div>
                <div>
                  <FieldLabel htmlFor="rep-lng">Longitude</FieldLabel>
                  <Input id="rep-lng" value={lng} onChange={(e) => setLng(e.target.value)} />
                </div>
              </div>

              <Button type="button" variant="outline" size="sm" onClick={detectGps}>
                <Crosshair className="h-4 w-4" aria-hidden="true" />
                Use Current GPS (or click map)
              </Button>

              <div>
                <FieldLabel htmlFor="rep-photo" hint="Optional, max 1.8MB">
                  Photograph
                </FieldLabel>
                <label
                  htmlFor="rep-photo"
                  className="flex items-center gap-2 min-h-[44px] rounded-xl border border-dashed border-[var(--border-subtle)] px-4 py-2 text-sm cursor-pointer hover:border-[#2563EB]"
                >
                  <Camera className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
                  <span>{photo ? 'Photo attached (click to change)' : 'Attach photograph'}</span>
                  <input
                    id="rep-photo"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handlePhotoUpload}
                    className="sr-only"
                  />
                </label>
                {photo && (
                  <img
                    src={photo.dataUrl}
                    alt="Uploaded barrier preview"
                    className="mt-2 max-h-36 rounded-xl border border-[var(--border-subtle)]"
                  />
                )}
              </div>

              {error && (
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                  {error}
                </p>
              )}
              {feedback && (
                <div
                  role="status"
                  className="rounded-xl bg-emerald-500/15 p-3 text-sm text-emerald-800 dark:text-emerald-200 flex items-center gap-2"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {feedback}
                </div>
              )}

              <Button type="submit" size="lg" className="w-full" disabled={submitting}>
                <Send className="h-4 w-4" aria-hidden="true" />
                {submitting ? 'Submitting...' : isOnline ? 'Submit Report' : 'Save Offline'}
              </Button>
            </form>
          </Card>

          <Card variant="elevated" className="lg:col-span-7 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold tracking-tight">Reported Barriers Map</h2>
              <Select
                aria-label="Filter reports by verification status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-44"
              >
                <option value="ALL">All Statuses</option>
                <option value="PENDING">Pending</option>
                <option value="VERIFIED">Verified</option>
                <option value="RESOLVED">Resolved</option>
                <option value="REJECTED">Rejected</option>
              </Select>
            </div>

            {!config.isBlind && (
              <InteractiveMap
                center={[Number(lat) || 37.7785, Number(lng) || -122.4175]}
                reports={reportsQuery.data?.reports ?? []}
                onMapClick={(clickLat, clickLng) => {
                  setLat(clickLat.toFixed(5));
                  setLng(clickLng.toFixed(5));
                }}
                heightClass="h-[340px]"
              />
            )}

            <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
              {reportsQuery.isLoading ? (
                <div className="space-y-2">
                  <Skeleton className="h-24" />
                  <Skeleton className="h-24" />
                </div>
              ) : (reportsQuery.data?.reports ?? []).length === 0 ? (
                <EmptyState
                  className="py-6 px-4"
                  icon={<Camera className="h-5 w-5" />}
                  title="No reports in this status filter"
                  description="Switch status filters above or submit a barrier report using the form."
                />
              ) : (
                (reportsQuery.data?.reports ?? []).map((rep) => (
                  <div key={rep.id} className="elevated-card rounded-xl p-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-sm">
                        {rep.category.replace(/_/g, ' ')}
                      </strong>
                      <Badge
                        tone={
                          rep.verificationStatus === 'VERIFIED'
                            ? 'red'
                            : rep.verificationStatus === 'RESOLVED'
                              ? 'teal'
                              : rep.verificationStatus === 'PENDING'
                                ? 'orange'
                                : 'slate'
                        }
                      >
                        {rep.verificationStatus}
                      </Badge>
                    </div>
                    <p className="text-sm text-[var(--text-secondary)]">{rep.description}</p>
                    {rep.photos[0] && (
                      <img
                        src={rep.photos[0].dataUrl}
                        alt="Reported barrier"
                        className="max-h-36 rounded-lg border border-[var(--border-subtle)]"
                      />
                    )}
                    <div className="text-xs text-[var(--text-secondary)] flex flex-wrap justify-between gap-2">
                      <span>
                        {rep.address || `${rep.latitude.toFixed(4)}, ${rep.longitude.toFixed(4)}`}
                      </span>
                      <span>{new Date(rep.createdAt).toLocaleString()}</span>
                    </div>
                    {rep.adminNote && (
                      <p className="text-xs font-medium text-[#3867FF]">
                        Admin note: {rep.adminNote}
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>
    </AppShell>
  );
}
