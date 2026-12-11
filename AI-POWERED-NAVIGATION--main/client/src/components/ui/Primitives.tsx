import React from 'react';
import { clsx } from 'clsx';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'accent' | 'outline' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
}

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  children,
  ...props
}: ButtonProps) {
  const variants = {
    primary:
      'bg-[#1D4ED8] text-white hover:bg-[#1E40AF] shadow-xs border border-[#1D4ED8]',
    secondary:
      'bg-[#0F172A] text-white hover:bg-[#1E293B] border border-slate-700 shadow-xs',
    accent:
      'bg-[#0F766E] text-white font-bold hover:bg-[#115E59] shadow-xs border border-[#0F766E]',
    outline:
      'surface-card hover:border-[#1D4ED8]/55 hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)]',
    danger:
      'bg-[#DC2626] text-white hover:bg-[#B91C1C] shadow-xs border border-[#DC2626]',
    ghost:
      'bg-transparent text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] border border-transparent',
  };

  const sizes = {
    sm: 'min-h-[40px] px-3.5 py-1.5 text-sm font-semibold',
    md: 'min-h-[44px] px-4.5 py-2.5 text-sm font-semibold',
    lg: 'min-h-[52px] px-6 py-3.5 text-base font-bold',
  };

  return (
    <button
      className={clsx(
        'inline-flex items-center justify-center gap-2 rounded-xl transition-all duration-200 active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100 cursor-pointer',
        variants[variant],
        sizes[size],
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export function Card({
  className,
  children,
  variant = 'default',
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  variant?: 'default' | 'glass' | 'elevated';
}) {
  const styles = {
    default: 'surface-card',
    glass: 'glass-surface shadow-sm',
    elevated: 'elevated-card shadow-sm',
  };
  return (
    <div
      className={clsx(
        'rounded-2xl p-5 transition-all duration-200',
        styles[variant],
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function Badge({
  tone = 'blue',
  className,
  children,
}: {
  tone?: 'blue' | 'purple' | 'cyan' | 'teal' | 'orange' | 'green' | 'amber' | 'red' | 'slate';
  className?: string;
  children: React.ReactNode;
}) {
  const tones = {
    blue: 'bg-[#3867FF]/12 text-[#3867FF] dark:text-[#7FA2FF] border-[#3867FF]/30',
    purple: 'bg-[#8057F5]/12 text-[#7044F0] dark:text-[#B99EFF] border-[#8057F5]/30',
    cyan: 'bg-[#25C9E8]/14 text-[#0E7490] dark:text-[#67E8F9] border-[#25C9E8]/35',
    teal: 'bg-[#12BFA5]/14 text-[#0F766E] dark:text-[#5EEAD4] border-[#12BFA5]/35',
    orange: 'bg-[#FF9B54]/16 text-[#C2410C] dark:text-[#FDBA74] border-[#FF9B54]/40',
    green: 'bg-emerald-500/14 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    amber: 'bg-amber-500/16 text-amber-800 dark:text-amber-300 border-amber-500/35',
    red: 'bg-red-500/14 text-red-700 dark:text-red-300 border-red-500/35',
    slate: 'bg-slate-500/12 text-[var(--text-secondary)] border-[var(--border-subtle)]',
  };
  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold tracking-tight',
        tones[tone],
        className
      )}
    >
      {children}
    </span>
  );
}

export function FieldLabel({
  htmlFor,
  children,
  hint,
}: {
  htmlFor: string;
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <div className="mb-1.5 flex items-baseline justify-between gap-2">
      <label
        htmlFor={htmlFor}
        className="block text-sm font-semibold text-[var(--text-primary)]"
      >
        {children}
      </label>
      {hint && <span className="text-xs font-medium text-[var(--text-secondary)]">{hint}</span>}
    </div>
  );
}

export function Input({
  className,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={clsx(
        'min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/80 transition-all duration-150 focus:border-[#3867FF] focus:ring-3 focus:ring-[#3867FF]/15 focus:outline-none',
        className
      )}
      {...props}
    />
  );
}

export function Select({
  className,
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={clsx(
        'min-h-[46px] w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] transition-all duration-150 focus:border-[#3867FF] focus:ring-3 focus:ring-[#3867FF]/15 focus:outline-none',
        className
      )}
      {...props}
    >
      {children}
    </select>
  );
}

export function Textarea({
  className,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={clsx(
        'w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/80 transition-all duration-150 focus:border-[#3867FF] focus:ring-3 focus:ring-[#3867FF]/15 focus:outline-none',
        className
      )}
      {...props}
    />
  );
}

export function ToggleSwitch({
  id,
  checked,
  onChange,
  label,
  description,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div>
        <label
          htmlFor={id}
          className="text-sm font-semibold text-[var(--text-primary)] cursor-pointer"
        >
          {label}
        </label>
        {description && (
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">{description}</p>
        )}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={clsx(
          'relative inline-flex h-8 w-14 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-200',
          checked
            ? 'bg-[#1D4ED8]'
            : 'bg-slate-400/50 dark:bg-slate-600'
        )}
      >
        <span className="sr-only">{label}</span>
        <span
          className={clsx(
            'pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-md transition-transform duration-200',
            checked ? 'translate-x-6' : 'translate-x-0.5'
          )}
        />
      </button>
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={clsx('skeleton-shimmer rounded-xl', className)}
    />
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon: React.ComponentType<{ className?: string }> | React.ReactElement;
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
}) {
  const renderedIcon = React.isValidElement(icon)
    ? icon
    : React.createElement(icon, { className: 'h-6 w-6' });
  return (
    <div
      className={clsx(
        'rounded-2xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-elevated)]/55 p-8 text-center flex flex-col items-center gap-3',
        className
      )}
    >
      <div
        aria-hidden="true"
        className="flex h-12 w-12 items-center justify-center rounded-xl bg-blue-600/10 text-[#1D4ED8] border border-blue-600/20"
      >
        {renderedIcon}
      </div>
      <div className="space-y-1 max-w-md">
        <h3 className="text-base font-bold">{title}</h3>
        <p className="text-xs sm:text-sm text-[var(--text-secondary)]">{description}</p>
      </div>
      {action && <div className="pt-1">{action}</div>}
    </div>
  );
}
