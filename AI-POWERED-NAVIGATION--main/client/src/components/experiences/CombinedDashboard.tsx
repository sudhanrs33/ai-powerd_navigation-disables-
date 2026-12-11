import { useState } from 'react';
import { EarOff, EyeOff, Layers, MessageSquare } from 'lucide-react';
import { useAccessibility } from '../../contexts/AccessibilityContext';
import { Badge } from '../ui/Primitives';
import { DeafDashboard } from './DeafDashboard';
import { BlindDashboard } from './BlindDashboard';
import { NonSpeakingDashboard } from './NonSpeakingDashboard';

export function CombinedDashboard() {
  const { isDeaf, isBlind, isNonSpeaking } = useAccessibility();

  const availableTabs: Array<{
    id: 'DEAF' | 'BLIND' | 'NON_SPEAKING';
    label: string;
    icon: typeof EarOff;
  }> = [];
  if (isBlind) availableTabs.push({ id: 'BLIND', label: 'Blind Audio-First', icon: EyeOff });
  if (isDeaf) availableTabs.push({ id: 'DEAF', label: 'Deaf & Captions', icon: EarOff });
  if (isNonSpeaking)
    availableTabs.push({ id: 'NON_SPEAKING', label: 'Non-Speaking AAC', icon: MessageSquare });

  const [focusedTab, setFocusedTab] = useState<'ALL' | 'DEAF' | 'BLIND' | 'NON_SPEAKING'>('ALL');

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 flex flex-wrap items-center justify-between gap-4 shadow-sm">
        <div className="flex items-center gap-3.5">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#1D4ED8] text-white">
            <Layers className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <p className="text-xs font-extrabold uppercase tracking-wider text-[#1D4ED8] dark:text-blue-400">
              Multi-Accessibility Combined Workspace
            </p>
            <h2 className="text-lg font-extrabold">
              All Selected Accessibility Capabilities Active Together
            </h2>
          </div>
        </div>

        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Switch active experience panel">
          <button
            type="button"
            role="tab"
            aria-selected={focusedTab === 'ALL'}
            onClick={() => setFocusedTab('ALL')}
            className={`min-h-[42px] rounded-xl px-4 py-1.5 text-sm font-bold cursor-pointer transition-colors ${
              focusedTab === 'ALL'
                ? 'bg-[#1D4ED8] text-white'
                : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[#1D4ED8]/50'
            }`}
          >
            Unified View
          </button>
          {availableTabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={focusedTab === tab.id}
                onClick={() => setFocusedTab(tab.id)}
                className={`min-h-[42px] inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-sm font-bold cursor-pointer transition-colors ${
                  focusedTab === tab.id
                    ? 'bg-[#1D4ED8] text-white'
                    : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[#1D4ED8]/50'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {focusedTab === 'ALL' && (
        <div className="space-y-8">
          <div className="flex flex-wrap gap-2">
            {isBlind && <Badge tone="blue">Audio Guidance + AI Camera Warnings Active</Badge>}
            {isDeaf && <Badge tone="orange">Visual &amp; Vibration Alerts + STT Active</Badge>}
            {isNonSpeaking && <Badge tone="teal">TTS + Quick Cards + Picture Board Active</Badge>}
          </div>
          {isBlind && <BlindDashboard />}
          {isNonSpeaking && <NonSpeakingDashboard />}
          {isDeaf && <DeafDashboard />}
        </div>
      )}

      {focusedTab === 'DEAF' && <DeafDashboard />}
      {focusedTab === 'BLIND' && <BlindDashboard />}
      {focusedTab === 'NON_SPEAKING' && <NonSpeakingDashboard />}
    </div>
  );
}
