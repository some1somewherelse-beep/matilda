import { formatDuration } from '../lib/rsvp';

const LENGTHS = [5, 10, 15, 25];

/** On the paused page: read for a set time, and a way to the shortcuts and gestures card. */
export function PausedExtras({
  remembered,
  leftMs,
  onSit,
  onEndSitting,
  onShortcuts,
}: {
  remembered: number;
  /** Time left in a sitting that is under way, or null. */
  leftMs: number | null;
  onSit: (minutes: number) => void;
  onEndSitting: () => void;
  onShortcuts: () => void;
}) {
  const stop = (e: React.PointerEvent) => e.stopPropagation();
  return (
    <div className="paused-extras" onPointerDown={stop} onPointerUp={stop}>
      {leftMs !== null ? (
        <p className="sitting">
          {formatDuration(leftMs)} left in this sitting.{' '}
          <button className="link" onClick={onEndSitting}>
            End the sitting
          </button>
        </p>
      ) : (
        <p className="sitting" role="group" aria-label="Read for a set time">
          <span>Read for</span>{' '}
          {LENGTHS.map((m, i) => (
            <span key={m}>
              {i > 0 && <span aria-hidden="true"> · </span>}
              <button className={`link sitting__len ${m === remembered ? 'is-on' : ''}`} onClick={() => onSit(m)} aria-label={`Read for ${m} minutes`}>
                {m}
              </button>
            </span>
          ))}{' '}
          <span>min</span>
        </p>
      )}
      <button className="link paused-extras__keys" onClick={onShortcuts}>
        Shortcuts and gestures
      </button>
    </div>
  );
}
