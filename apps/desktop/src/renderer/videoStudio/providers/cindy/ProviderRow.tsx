// Adapted from Cindy 59ac4ce6, Copyright 2026 XD Inc., Apache-2.0. Studio: scoped CSS and local labels.
import type { ButtonHTMLAttributes, ReactNode } from 'react';

export function ProviderRow({
  icon,
  name,
  meta,
  beta,
  busy,
  className,
  ...buttonProps
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'name'> & {
  icon: ReactNode;
  name: string;
  meta: string;
  beta?: boolean;
  busy?: boolean;
}) {
  return (
    <button
      {...buttonProps}
      data-settings-search-action="Select a provider to open its connection setup"
      type="button"
      title={name}
      disabled={busy || buttonProps.disabled}
      aria-busy={busy}
      className={[
        'flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[var(--settings-menu-bg-hover)]',
        className,
      ].filter(Boolean).join(' ')}
    >
      <span
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
        style={{
          backgroundColor: 'var(--settings-integration-avatar-bg)',
          border: '1px solid var(--settings-integration-avatar-border)',
          color: 'var(--settings-integration-avatar-icon)',
        }}
      >
        {busy ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : icon}
      </span>
      <span
        className="min-w-0 flex-1 truncate text-13 font-medium"
        style={{ color: 'var(--settings-section-title)' }}
      >
        {name}
      </span>
      {beta && (
        <span className="cy-beta">Beta</span>
      )}
      {/* meta 可收缩截断:en 等长文案在窄弹窗下不得把名称挤出(PR #1102 review)。 */}
      <span className="min-w-0 truncate text-11" style={{ color: 'var(--text-tertiary)' }}>
        {meta}
      </span>
    </button>
  );
}
