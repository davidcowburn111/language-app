/** Small shared UI pieces. */
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { dismissToast, go, toast } from '../../state';

export function Header({ title, sub, backTo, right }: { title: string; sub?: string; backTo?: string; right?: ComponentChildren }) {
  return (
    <header class="topbar">
      {backTo !== undefined ? (
        <button class="icon-btn" aria-label="Back" onClick={() => go(backTo)}>
          ‹
        </button>
      ) : (
        <span class="topbar-spacer" />
      )}
      <div class="topbar-title">
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      <div class="topbar-right">{right}</div>
    </header>
  );
}

export function Page({ children, wide }: { children: ComponentChildren; wide?: boolean }) {
  return <main class={wide ? 'page page-wide' : 'page'}>{children}</main>;
}

export function Card({ children, class: cls, ...rest }: { children: ComponentChildren; class?: string } & JSX.HTMLAttributes<HTMLDivElement>) {
  return (
    <div class={`card ${cls ?? ''}`} {...rest}>
      {children}
    </div>
  );
}

/**
 * A labelled form field. Use group for anything that isn't a single input (a recorder, radio buttons):
 * a <label> would pass taps on its text to the first button inside it.
 */
export function Field({ label, hint, children, group }: { label: string; hint?: string; children: ComponentChildren; group?: boolean }) {
  const inner = (
    <>
      <span class="field-label">{label}</span>
      {children}
      {hint && <span class="field-hint">{hint}</span>}
    </>
  );
  return group ? (
    <div class="field" role="group" aria-label={label}>
      {inner}
    </div>
  ) : (
    <label class="field">{inner}</label>
  );
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div class="spinner" role="status">
      <span class="spinner-dot" />
      {label}
    </div>
  );
}

export function Empty({ icon, title, children }: { icon: string; title: string; children?: ComponentChildren }) {
  return (
    <div class="empty">
      <div class="empty-icon">{icon}</div>
      <h2>{title}</h2>
      {children}
    </div>
  );
}

export function Progress({ value, label }: { value: number; label?: string }) {
  return (
    <div class="progress" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div class="progress-fill" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

export function Badge({ children, tone = 'neutral' }: { children: ComponentChildren; tone?: 'neutral' | 'good' | 'warn' | 'bad' | 'accent' }) {
  return <span class={`badge badge-${tone}`}>{children}</span>;
}

export function ErrorNote({ error }: { error: string | null }) {
  return error ? (
    <p class="error" role="alert">
      {error}
    </p>
  ) : null;
}

export function ToastHost() {
  const t = toast.value;
  return t ? (
    <div class={`toast ${t.action ? 'has-action' : ''}`} role="status" key={t.id}>
      <span>{t.text}</span>
      {t.action && (
        <button
          class="toast-action"
          onClick={() => {
            dismissToast();
            t.action!.run();
          }}
          data-testid="toast-action"
        >
          {t.action.label}
        </button>
      )}
    </div>
  ) : null;
}

/** Run an async action with busy/error state. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error)?.message ?? String(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

/** Load data for a screen; reload() fetches again. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    setError(null);
    load()
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError((e as Error)?.message ?? String(e)));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { data, error, reload: () => setN((x) => x + 1), setData };
}
