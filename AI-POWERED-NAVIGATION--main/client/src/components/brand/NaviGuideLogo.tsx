import { clsx } from 'clsx';

interface NaviGuideLogoProps {
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  animated?: boolean;
  showWordmark?: boolean;
  wordmarkTone?: 'auto' | 'light' | 'dark';
  subtitle?: string;
  className?: string;
}

const SIZE_MAP = {
  xs: 28,
  sm: 36,
  md: 44,
  lg: 60,
  xl: 80,
} as const;

/**
 * Architectural Civic Transit & Accessibility Mark for NAVIGUIDE.
 */
export function NaviGuideLogo({
  size = 'sm',
  animated = false,
  showWordmark = false,
  wordmarkTone = 'auto',
  subtitle,
  className,
}: NaviGuideLogoProps) {
  const px = SIZE_MAP[size];

  const textClass =
    wordmarkTone === 'light'
      ? 'text-white'
      : wordmarkTone === 'dark'
        ? 'text-slate-900'
        : 'text-[var(--text-primary)]';

  const subClass =
    wordmarkTone === 'light'
      ? 'text-slate-300'
      : 'text-[var(--text-secondary)]';

  return (
    <span
      className={clsx(
        'inline-flex items-center gap-2.5 select-none',
        className
      )}
    >
      <span
        className={clsx(
          'inline-flex shrink-0 items-center justify-center',
          animated && 'transition-transform duration-200 hover:scale-[1.03]'
        )}
        style={{ width: px, height: px }}
      >
        <svg
          width={px}
          height={px}
          viewBox="0 0 48 48"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          role="img"
          aria-label="NAVIGUIDE AI logo"
        >
          <rect x="2" y="2" width="44" height="44" rx="11" fill="#1D4ED8" />
          <path
            d="M24 10C17.925 10 13 14.925 13 21C13 29.25 24 38 24 38C24 38 35 29.25 35 21C35 14.925 30.075 10 24 10Z"
            fill="#FFFFFF"
          />
          <path
            d="M24 15.5L28.5 23.5H25.2V28H22.8V23.5H19.5L24 15.5Z"
            fill="#0F172A"
          />
        </svg>
      </span>

      {showWordmark && (
        <span className="flex flex-col leading-none">
          <span
            className={clsx(
              'font-display font-bold tracking-tight',
              size === 'xl'
                ? 'text-2xl sm:text-3xl'
                : size === 'lg'
                  ? 'text-xl'
                  : 'text-base sm:text-lg',
              textClass
            )}
          >
            NAVIGUIDE{' '}
            <span className={wordmarkTone === 'light' ? 'text-sky-300' : 'text-[#1D4ED8] dark:text-sky-400'}>
              AI
            </span>
          </span>
          {subtitle && (
            <span className={clsx('text-[11px] font-medium mt-0.5', subClass)}>
              {subtitle}
            </span>
          )}
        </span>
      )}
    </span>
  );
}

export function NaviGuideLoader({
  label = 'Loading your personalized NAVIGUIDE AI workspace...',
}: {
  label?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="min-h-[260px] flex flex-col items-center justify-center gap-4 p-8 text-center"
    >
      <NaviGuideLogo size="lg" />
      <p className="text-sm font-semibold text-[var(--text-secondary)] max-w-sm">
        {label}
      </p>
    </div>
  );
}
