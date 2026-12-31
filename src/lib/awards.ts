import { collection, limit, onSnapshot, query, where, type Firestore, type Unsubscribe } from 'firebase/firestore';
import { call } from './callable';
import { AREA_GROUP_HEADINGS } from './programs';

/** Mirrors `AWARD_IDS` in functions/src/awards.ts; the server rejects any other id. */
export type AwardId = 'innovate' | 'design' | 'control' | 'connect' | 'motivate' | 'reach' | 'sustain' | 'think' | 'inspire';
export type AwardGroup = 'mci' | 'ta' | 'doc';

/** One thing the team measures for an award. Text, because "±0.5 in" is a result too. */
export type AwardMetric = { id: string; label: string; current: string; target: string; achieved: boolean };

export type AwardDefinition = {
  id: AwardId;
  name: string;
  group: AwardGroup;
  starterMetrics: readonly Pick<AwardMetric, 'id' | 'label' | 'target'>[];
};

export const AWARD_GROUPS: readonly { id: AwardGroup; heading: string }[] = [
  { id: 'mci', heading: AREA_GROUP_HEADINGS.mci },
  { id: 'ta', heading: AREA_GROUP_HEADINGS.ta },
  { id: 'doc', heading: 'Documentation & All-Around Awards' }
];

/** Matches `MAX_AWARD_METRICS` in functions/src/awards.ts. */
export const MAX_AWARD_METRICS = 12;

/**
 * The FTC awards, with the measures a team starts from before it has saved
 * anything. They carry a suggested target and never a result: results belong
 * to one team, so they live in that team's `teamAwards` records.
 */
export const AWARDS: readonly AwardDefinition[] = [
  {
    id: 'innovate',
    name: 'Innovate Award',
    group: 'mci',
    starterMetrics: [
      { id: 'cycle_reduction', label: 'Cycle-Time Reduction', target: '-25% (<3.5s)' },
      { id: 'prototypes_tested', label: 'Prototypes Tested', target: '3+' },
      { id: 'test_cycles', label: 'Test Cycles Logged', target: '100' },
      { id: 'failure_rate', label: 'Mechanism Failure Rate', target: '<3%' },
      { id: 'match_scoring', label: 'Match Scoring Success Rate', target: '85%+' }
    ]
  },
  {
    id: 'design',
    name: 'Design Award',
    group: 'mci',
    starterMetrics: [
      { id: 'cad_revisions', label: 'CAD Revisions Completed', target: '12+' },
      { id: 'subsystems_modeled', label: 'Subsystems Modeled', target: '4' },
      { id: 'robot_weight', label: 'Total Robot Weight', target: '<30 lbs' },
      { id: 'cog_height', label: 'Center-of-Gravity Height', target: '<7.5 in' },
      { id: 'pit_swap_time', label: 'Pit Swap / Repair Time', target: '<120 sec' }
    ]
  },
  {
    id: 'control',
    name: 'Control Award',
    group: 'mci',
    starterMetrics: [
      { id: 'pos_accuracy', label: 'Position Accuracy', target: '±1.0 in' },
      { id: 'head_accuracy', label: 'Heading Accuracy', target: '±2.0°' },
      { id: 'loop_latency', label: 'Loop / Correction Latency', target: '<300 ms' },
      { id: 'auto_runs', label: 'Autonomous Test Runs', target: '50' },
      { id: 'auto_scoring', label: 'Autonomous Scoring Rate', target: '90%+' }
    ]
  },
  {
    id: 'connect',
    name: 'Connect Award',
    group: 'ta',
    starterMetrics: [
      { id: 'industry_pros', label: 'Industry/STEM Pros Engaged', target: '10' },
      { id: 'recs_applied', label: 'Technical Recs Applied', target: '5' },
      { id: 'workshops_run', label: 'Internal Skill Workshops Run', target: '10' },
      { id: 'rookie_ramp', label: 'Rookie Ramp-Up Time', target: '≤8 wks' },
      { id: 'partner_orgs', label: 'Partner Organizations', target: '4' }
    ]
  },
  {
    id: 'motivate',
    name: 'Motivate Award',
    group: 'ta',
    starterMetrics: [
      { id: 'milestones_pct', label: 'Milestones Completed on Schedule', target: '85%+' },
      { id: 'live_demos', label: 'Live Demos / Outreach Events', target: '6' },
      { id: 'attendees_reached', label: 'Event Attendees Reached', target: '350+' },
      { id: 'rival_assisted', label: 'Rival/Alliance Teams Assisted', target: '8' }
    ]
  },
  {
    id: 'reach',
    name: 'Reach Award',
    group: 'ta',
    starterMetrics: [
      { id: 'teams_mentored', label: 'Teams Mentored', target: '2' },
      { id: 'teams_assisted', label: 'Teams Assisted', target: '35+' },
      { id: 'dume_downloads', label: 'Open-source downloads', target: '50' },
      { id: 'first_time_participants', label: 'First-Time Participants Onboarded', target: '40' },
      { id: 'guides_published', label: 'Reusable Guides/Templates Published', target: '3' },
      { id: 'underrep_youth', label: 'Underrepresented Youth Reached', target: '150' }
    ]
  },
  {
    id: 'sustain',
    name: 'Sustain Award',
    group: 'ta',
    starterMetrics: [
      { id: 'funds_raised', label: 'Funds Raised', target: '$5,000' },
      { id: 'reserve_buffer', label: 'Budget Reserve Buffer', target: '20%' },
      { id: 'tasks_tracked', label: 'Project Tasks Tracked', target: '25' },
      { id: 'documented_sops', label: 'Documented SOPs', target: '10' },
      { id: 'succession_rate', label: 'Leadership/Role Succession Rate', target: '80%' }
    ]
  },
  {
    id: 'think',
    name: 'Think Award',
    group: 'doc',
    starterMetrics: [
      { id: 'eng_logs', label: 'Engineering Log Entries', target: '20' },
      { id: 'tradeoff_charts', label: 'Trade-Off Tables / Test Charts', target: '6' },
      { id: 'portfolio_pages', label: 'Portfolio Page Count', target: '15 pages' },
      { id: 'season_horizon', label: 'Season Plan Horizon', target: '12 mos' }
    ]
  },
  {
    id: 'inspire',
    name: 'Inspire Award',
    group: 'doc',
    starterMetrics: [
      { id: 'tournament_rank', label: 'Tournament Rank / Percentile', target: 'Top 20%' },
      { id: 'metric_coverage', label: 'Cross-Category Metric Coverage', target: '100%' },
      { id: 'total_touchpoints', label: 'Total Community/Industry Touchpoints', target: '500' }
    ]
  }
];

export type TeamAward = AwardDefinition & {
  summary: string;
  metrics: AwardMetric[];
  /** 0 until the award is first saved. */
  version: number;
};

export type AwardRecord = { awardId: string; summary: string; metrics: AwardMetric[]; version: number };

function text(value: unknown) {
  return typeof value === 'string' ? value : '';
}

export function parseAwardRecord(data: Record<string, unknown>): AwardRecord {
  const metrics = Array.isArray(data.metrics) ? data.metrics : [];
  return {
    awardId: text(data.awardId),
    summary: text(data.summary),
    metrics: metrics
      .filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === 'object')
      .map((entry) => ({
        id: text(entry.id),
        label: text(entry.label),
        current: text(entry.current),
        target: text(entry.target),
        achieved: entry.achieved === true
      })),
    version: typeof data.version === 'number' ? data.version : 0
  };
}

/** Every award in catalog order: the team's record where it has one, otherwise the starter measures. */
export function mergeAwards(records: readonly AwardRecord[]): TeamAward[] {
  const byId = new Map(records.map((record) => [record.awardId, record]));
  return AWARDS.map((award) => {
    const record = byId.get(award.id);
    return {
      ...award,
      summary: record?.summary ?? '',
      metrics: record?.metrics ?? award.starterMetrics.map((metric) => ({ ...metric, current: '', achieved: false })),
      version: record?.version ?? 0
    };
  });
}

/** Counted from the measures, never typed in, so it cannot disagree with them. */
export function targetsMet(awards: readonly Pick<TeamAward, 'metrics'>[]): { met: number; total: number } {
  const metrics = awards.flatMap((award) => award.metrics);
  return { met: metrics.filter((metric) => metric.achieved).length, total: metrics.length };
}

type AwardDraft = Pick<TeamAward, 'summary' | 'metrics'>;

/**
 * Moves a draft onto a teammate's newer save. `base` is what the form opened
 * with: a field the editor changed keeps their text, everything else takes the
 * teammate's.
 */
export function rebaseAward(base: AwardDraft, draft: AwardDraft, latest: AwardDraft): AwardDraft {
  const pick = <T>(was: T | undefined, mine: T, theirs: T) => (mine === was ? theirs : mine);
  const find = (metrics: readonly AwardMetric[], id: string) => metrics.find((metric) => metric.id === id);

  const merged = latest.metrics.flatMap((theirs) => {
    const was = find(base.metrics, theirs.id);
    const mine = find(draft.metrics, theirs.id);
    // Missing from the draft: removed by the editor, or new from the teammate.
    if (!mine) return was ? [] : [theirs];
    const current = pick(was?.current, mine.current, theirs.current);
    return [{
      id: theirs.id,
      label: pick(was?.label, mine.label, theirs.label),
      current,
      target: pick(was?.target, mine.target, theirs.target),
      achieved: current.trim() ? pick(was?.achieved, mine.achieved, theirs.achieved) : false
    }];
  });
  // Added by the editor, or removed by the teammate after the editor changed it.
  const kept = draft.metrics.filter((mine) => {
    if (find(latest.metrics, mine.id)) return false;
    const was = find(base.metrics, mine.id);
    return !was || was.label !== mine.label || was.current !== mine.current || was.target !== mine.target || was.achieved !== mine.achieved;
  });
  return { summary: pick(base.summary, draft.summary, latest.summary), metrics: [...merged, ...kept] };
}

export function subscribeTeamAwards(
  firestore: Firestore,
  teamId: string,
  onNext: (awards: TeamAward[]) => void,
  onError: (error: Error) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(firestore, 'teamAwards'), where('teamId', '==', teamId), limit(AWARDS.length)),
    (snapshot) => onNext(mergeAwards(snapshot.docs.map((entry) => parseAwardRecord(entry.data())))),
    onError
  );
}

export type UpdateTeamAwardInput = {
  teamId: string;
  awardId: AwardId;
  operationId: string;
  expectedVersion: number;
  summary: string;
  metrics: AwardMetric[];
};

export function updateTeamAward(input: UpdateTeamAwardInput) {
  return call<UpdateTeamAwardInput, { awardId: AwardId; version: number }>('updateTeamAward', input);
}
