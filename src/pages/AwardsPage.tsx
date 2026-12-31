import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Check, Circle } from 'lucide-react';
import { StatePanel } from '@/components/StatePanel';
import { useAuth } from '@/lib/auth-context';
import {
  AWARD_GROUPS,
  MAX_AWARD_METRICS,
  rebaseAward,
  subscribeTeamAwards,
  targetsMet,
  updateTeamAward,
  type AwardMetric,
  type TeamAward
} from '@/lib/awards';
import { percentOf } from '@/lib/dashboard-view';
import { canEditTasks } from '@/lib/domain';
import { getFirebaseServices } from '@/lib/firebase';
import { createOperationId } from '@/lib/ids';
import { teamProgram } from '@/lib/programs';
import { getRequestState, type RequestState } from '@/lib/request-state';
import { useTeamContext } from '@/lib/team-context';
import { useOnlineStatus } from '@/lib/use-online-status';
import '@/styles/dashboard.css';
import '@/styles/awards.css';

function AwardMeter({ label, met, total }: { label: string; met: number; total: number }) {
  const percent = percentOf(met, total);
  return (
    <div
      className="meter"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={`${met} of ${total} targets met`}
    >
      <span style={{ '--value': String(percent) } as CSSProperties} />
    </div>
  );
}

/** Ticked as met with nothing in Result: shown beside the box, and blocks saving. */
function needsResult(metric: AwardMetric) {
  return metric.achieved && !metric.current.trim();
}

/**
 * Edits one award. `base` is the save the form started from, not the live one,
 * so a teammate's save in the meantime is a conflict rather than lost. The
 * editor then brings those changes in and keeps their own.
 *
 * `tickedId` is a measure whose circle was clicked before it had a result: it
 * opens ticked, with the cursor where the result goes.
 */
function AwardForm({ award, tickedId, teamId, online, onClose }: { award: TeamAward; tickedId: string | null; teamId: string; online: boolean; onClose: () => void }) {
  const [base, setBase] = useState(award);
  const [summary, setSummary] = useState(award.summary);
  const [metrics, setMetrics] = useState<AwardMetric[]>(() => award.metrics.map((metric) => (metric.id === tickedId ? { ...metric, achieved: true } : metric)));
  const [busy, setBusy] = useState(false);
  const [requestState, setRequestState] = useState<RequestState | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  function change(id: string, patch: Partial<AwardMetric>) {
    setMetrics((current) => current.map((metric) => (metric.id === id ? { ...metric, ...patch } : metric)));
  }

  // Not while saving: our own save can reach the page before the call returns.
  const hasNewerSave = !busy && award.version !== base.version;

  function bringInChanges() {
    const next = rebaseAward(base, { summary, metrics }, award);
    setSummary(next.summary);
    setMetrics(next.metrics);
    setBase(award);
    setRequestState(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !online || hasNewerSave) return;
    // The server refuses these too; the message beside the box says why.
    if (metrics.some(needsResult)) {
      formRef.current?.querySelector<HTMLInputElement>('input[aria-invalid="true"]')?.focus();
      return;
    }
    setBusy(true);
    setRequestState(null);
    try {
      await updateTeamAward({ teamId, awardId: award.id, operationId: createOperationId(), expectedVersion: base.version, summary, metrics });
      onClose();
    } catch (error) {
      setRequestState(getRequestState(error, online));
      setBusy(false);
    }
  }

  return (
    <form ref={formRef} className="award-form" aria-label={`Edit ${award.name}`} onSubmit={(event) => void submit(event)}>
      {requestState && !hasNewerSave ? <StatePanel {...requestState} actionLabel="Dismiss" onAction={() => setRequestState(null)} autoFocus /> : null}
      <label className="award-form__field">What we did
        <textarea value={summary} onChange={(event) => setSummary(event.target.value)} rows={3} maxLength={600} autoFocus={!tickedId} />
      </label>
      {metrics.map((metric, index) => (
        <fieldset key={metric.id} className="award-form__metric">
          <legend>Measure {index + 1}</legend>
          <label className="award-form__field award-form__field--wide">Name
            <input value={metric.label} onChange={(event) => change(metric.id, { label: event.target.value })} maxLength={120} required />
          </label>
          <label className="award-form__field">Result
            <input value={metric.current} onChange={(event) => change(metric.id, { current: event.target.value })} maxLength={80} autoFocus={metric.id === tickedId} aria-invalid={needsResult(metric)} aria-describedby={needsResult(metric) ? `needs-result-${metric.id}` : undefined} />
          </label>
          <label className="award-form__field">Target
            <input value={metric.target} onChange={(event) => change(metric.id, { target: event.target.value })} maxLength={80} />
          </label>
          <div>
            <label className="award-form__check">
              <input type="checkbox" checked={metric.achieved} onChange={(event) => change(metric.id, { achieved: event.target.checked })} />
              Target met
            </label>
            {needsResult(metric) ? <p id={`needs-result-${metric.id}`} className="award-form__error" role="alert">The result is empty. Fill in the result first.</p> : null}
          </div>
          <button className="text-button" type="button" aria-label={`Remove ${metric.label || `measure ${index + 1}`}`} onClick={() => setMetrics((current) => current.filter((entry) => entry.id !== metric.id))}>Remove</button>
        </fieldset>
      ))}
      {metrics.length < MAX_AWARD_METRICS ? (
        <button className="text-button award-form__add" type="button" onClick={() => setMetrics((current) => [...current, { id: createOperationId('measure'), label: '', current: '', target: '', achieved: false }])}>Add a measure</button>
      ) : null}
      {hasNewerSave ? (
        <div className="award-form__notice" role="status">
          <p>This award was saved again after you opened it. Bring those changes in, check the form, then save. What you typed stays.</p>
          <button className="button button--ghost" type="button" onClick={bringInChanges}>Bring in changes</button>
        </div>
      ) : null}
      <div className="award-form__actions">
        <button className="button" type="submit" disabled={busy || !online || hasNewerSave}>{busy ? 'Saving…' : 'Save'}</button>
        <button className="button button--ghost" type="button" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

function AwardCard({ award, teamId, canEdit, online }: { award: TeamAward; teamId: string; canEdit: boolean; online: boolean }) {
  // `tickedId` is set when a circle with no result opened the form.
  const [editing, setEditing] = useState<{ tickedId: string | null } | null>(null);
  const [calling, setCalling] = useState(false);
  const [savedVersion, setSavedVersion] = useState(0);
  const [requestState, setRequestState] = useState<RequestState | null>(null);
  const { met, total } = targetsMet([award]);
  // Until our own save reaches the page, another click would send a stale version.
  const saving = calling || award.version < savedVersion;

  async function toggleMet(metric: AwardMetric) {
    if (!online || saving) return;
    setRequestState(null);
    if (!metric.achieved && !metric.current.trim()) {
      setEditing({ tickedId: metric.id });
      return;
    }
    setCalling(true);
    try {
      const metrics = award.metrics.map((entry) => (entry.id === metric.id ? { ...entry, achieved: !metric.achieved } : entry));
      const saved = await updateTeamAward({ teamId, awardId: award.id, operationId: createOperationId(), expectedVersion: award.version, summary: award.summary, metrics });
      setSavedVersion(saved.version);
    } catch (error) {
      setRequestState(getRequestState(error, online));
    } finally {
      setCalling(false);
    }
  }

  return (
    <article className="dash-card award-card" aria-labelledby={`award-${award.id}`}>
      <div className="award-card__head">
        <h3 id={`award-${award.id}`}>{award.name}</h3>
        <span>{met} of {total} targets met</span>
      </div>
      <AwardMeter label={`${award.name} targets met`} met={met} total={total} />
      {editing ? <AwardForm award={award} tickedId={editing.tickedId} teamId={teamId} online={online} onClose={() => setEditing(null)} /> : (
        <>
          {requestState ? <StatePanel {...requestState} actionLabel="Dismiss" onAction={() => setRequestState(null)} autoFocus /> : null}
          {award.summary ? <p className="award-card__summary">{award.summary}</p> : null}
          {award.metrics.length ? (
            <ul className="award-metrics">
              {award.metrics.map((metric) => (
                <li key={metric.id} className={metric.achieved ? 'is-met' : undefined}>
                  {canEdit ? (
                    <button className="award-metrics__toggle" type="button" aria-pressed={metric.achieved} aria-label={`${metric.label}: target met`} title={metric.achieved ? 'Mark as not met' : 'Mark as met'} disabled={!online || saving} onClick={() => void toggleMet(metric)}>
                      {metric.achieved ? <Check size={16} aria-hidden="true" /> : <Circle size={16} aria-hidden="true" />}
                    </button>
                  ) : metric.achieved ? <Check size={16} role="img" aria-label="Target met" /> : <Circle size={16} role="img" aria-label="Target not met yet" />}
                  <span className="award-metrics__label">{metric.label}</span>
                  <span className="award-metrics__result">
                    <strong>{metric.current || 'No result yet'}</strong>
                    {metric.target ? <small>Target {metric.target}</small> : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : <p className="dash-empty">No measures yet.</p>}
          {canEdit ? <button className="text-button award-card__edit" type="button" aria-label={`Edit ${award.name}`} disabled={!online || saving} onClick={() => { setRequestState(null); setEditing({ tickedId: null }); }}>Edit</button> : null}
        </>
      )}
    </article>
  );
}

/** What an FTC team has done toward each award, grouped the way the awards are. */
export function AwardsPage() {
  const { user } = useAuth();
  const { activeTeam, status: teamStatus } = useTeamContext();
  const online = useOnlineStatus();
  const firestore = getFirebaseServices().firestore;
  const teamId = activeTeam?.teamId ?? null;
  const isFtc = teamProgram(activeTeam?.team) === 'ftc';
  const [loaded, setLoaded] = useState<{ teamId: string; awards: TeamAward[] } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setError(null);
    if (!teamId || !isFtc) return undefined;
    return subscribeTeamAwards(firestore, teamId, (awards) => setLoaded({ teamId, awards }), setError);
  }, [attempt, firestore, isFtc, teamId]);

  if (teamStatus === 'loading') return <StatePanel variant="loading" title="Loading awards" message="Checking your active team membership." />;
  if (!teamId || !user) return <StatePanel variant="empty" title="Choose a team" message="Awards become available after an active team membership is selected." />;
  if (!isFtc) return <StatePanel variant="empty" title="Awards are for FTC teams" message="This team is not set up as a FIRST Tech Challenge team. Switch to an FTC team to see its awards." />;
  if (error) return <StatePanel {...getRequestState(error, online)} actionLabel="Retry" onAction={() => setAttempt((current) => current + 1)} autoFocus />;
  // The previous team's awards must not show while the new team's load.
  if (loaded?.teamId !== teamId) return <StatePanel variant="loading" title="Loading awards" message="Fetching this team's awards." />;

  const { awards } = loaded;
  const { met, total } = targetsMet(awards);
  const canEdit = canEditTasks(activeTeam);

  return (
    <div className="reference-page awards-page">
      {!online ? <StatePanel variant="offline" title="You are offline" message="Existing data may be stale. Reconnect to edit awards." /> : null}
      <header className="dashboard-header">
        <div>
          <span className="eyebrow">AWARDS</span>
          <h1>Award evidence</h1>
          <p>What the team has done toward each award, with results against the season targets.</p>
        </div>
      </header>
      <section className="dash-card awards-total" aria-labelledby="awards-total-title">
        <div className="award-card__head">
          <h2 id="awards-total-title">All awards</h2>
          <span>{met} of {total} targets met</span>
        </div>
        <AwardMeter label="Targets met across all awards" met={met} total={total} />
      </section>
      {AWARD_GROUPS.map((group) => (
        <section key={group.id} className="award-group" aria-labelledby={`award-group-${group.id}`}>
          <h2 id={`award-group-${group.id}`}>{group.heading}</h2>
          <div className="award-grid">
            {awards.filter((award) => award.group === group.id).map((award) => (
              <AwardCard key={`${teamId}_${award.id}`} award={award} teamId={teamId} canEdit={canEdit} online={online} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
