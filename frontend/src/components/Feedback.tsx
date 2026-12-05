/** Loading, error and empty states shared by the data-driven screens. */

export function LoadingBlock({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="state-block" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <p>{label}</p>
    </div>
  );
}

export function ErrorBlock({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="state-block state-error" role="alert">
      <span className="state-icon" aria-hidden="true">
        !
      </span>
      <p>{message}</p>
      {onRetry && (
        <button type="button" className="btn btn-secondary" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

/**
 * Photos could not be loaded, shown beside content that did load. The message
 * must not be confused with "this listing has no photos".
 */
export function PhotoLoadNotice({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="photo-load-notice" role="alert">
      <span className="state-icon" aria-hidden="true">
        !
      </span>
      <p>{message}</p>
      {onRetry && (
        <button type="button" className="btn btn-secondary" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function EmptyBlock({
  title,
  message,
  action,
}: {
  title: string;
  message: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className="empty-state">
      <span aria-hidden="true">⌕</span>
      <h2>{title}</h2>
      <p>{message}</p>
      {action && (
        <button type="button" className="btn btn-primary" onClick={action.onClick}>
          {action.label}
        </button>
      )}
    </div>
  );
}

export function NotConfigured() {
  return (
    <div className="state-block state-error" role="alert">
      <span className="state-icon" aria-hidden="true">
        !
      </span>
      <p>
        The marketplace backend is not configured. Set VITE_SUPABASE_URL and
        VITE_SUPABASE_PUBLISHABLE_KEY, then reload.
      </p>
    </div>
  );
}
