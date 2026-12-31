import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import {
  assertTaskEditorInTransaction,
  auditRecord,
  isTaskEditor,
  optionalText,
  requireOperationReceipt,
  requireString,
  requireTeamId,
  requireTeamMember,
  requireText,
  teamOperationRef
} from './phase2.js';
import { teamProgram } from './programs.js';

/**
 * What an FTC team has done toward each award: a short summary and a list of
 * measures, each with the team's result beside its season target.
 *
 * One document per team and award, `teamAwards/{teamId}_{awardId}`, created the
 * first time someone saves that award. Until then the page shows the starter
 * measures in `src/lib/awards.ts` with no results.
 */
export const AWARD_IDS = ['innovate', 'design', 'control', 'connect', 'motivate', 'reach', 'sustain', 'think', 'inspire'] as const;
export type AwardId = (typeof AWARD_IDS)[number];

export const MAX_AWARD_METRICS = 12;
const AWARD_OPERATION_KIND = 'award.update';

export type AwardMetric = { id: string; label: string; current: string; target: string; achieved: boolean };

export function requireAwardId(value: unknown): AwardId {
  if (!AWARD_IDS.includes(value as AwardId)) throw new HttpsError('invalid-argument', 'Award is invalid.');
  return value as AwardId;
}

/** Results and targets are text on purpose: "±0.5 in" and "<90 sec" are results too. */
export function validateAwardMetrics(value: unknown): AwardMetric[] {
  if (!Array.isArray(value) || value.length > MAX_AWARD_METRICS) {
    throw new HttpsError('invalid-argument', `An award can have up to ${MAX_AWARD_METRICS} measures.`);
  }
  const seen = new Set<string>();
  return value.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object') throw new HttpsError('invalid-argument', 'Award measure is invalid.');
    const record = entry as Record<string, unknown>;
    const id = requireString(record.id, 'Measure ID', 80);
    if (seen.has(id)) throw new HttpsError('invalid-argument', 'Each measure needs its own ID.');
    seen.add(id);
    const current = optionalText(record.current, 'Result', 80);
    if (typeof record.achieved !== 'boolean') throw new HttpsError('invalid-argument', 'Target met must be yes or no.');
    if (record.achieved && !current) throw new HttpsError('invalid-argument', 'Enter a result before marking a target as met.');
    return {
      id,
      label: requireText(record.label, 'Measure name', 120),
      current,
      target: optionalText(record.target, 'Target', 80),
      achieved: record.achieved
    };
  });
}

/** `0` means "nothing saved yet": the caller is creating the award's record. */
export function nextAwardVersion(stored: unknown, expected: unknown): number {
  if (typeof expected !== 'number' || !Number.isInteger(expected) || expected < 0) {
    throw new HttpsError('invalid-argument', 'Expected version is invalid.');
  }
  const current = typeof stored === 'number' ? stored : 0;
  if (current !== expected) throw new HttpsError('aborted', 'This award changed while you were editing. Reopen it and try again.');
  return current + 1;
}

/** Same editors as the tracker: coaches, team leaders and students. */
export const updateTeamAward = async (request: CallableRequest<Record<string, unknown>>) => {
  const teamId = requireTeamId(request);
  const actor = await requireTeamMember(request, teamId);
  if (!isTaskEditor(actor)) throw new HttpsError('permission-denied', 'Your role can view awards but cannot edit them.');
  const input = request.data ?? {};
  const awardId = requireAwardId(input.awardId);
  const summary = optionalText(input.summary, 'Award summary', 600);
  const metrics = validateAwardMetrics(input.metrics);
  const db = getFirestore();
  const awardRef = db.doc(`teamAwards/${teamId}_${awardId}`);
  const operationRef = teamOperationRef(teamId, AWARD_OPERATION_KIND, input.operationId);
  const version = await db.runTransaction(async (transaction) => {
    await assertTaskEditorInTransaction(transaction, teamId, actor);
    const [team, award, operation] = await Promise.all([
      transaction.get(db.doc(`teams/${teamId}`)),
      transaction.get(awardRef),
      transaction.get(operationRef)
    ]);
    if (operation.exists) {
      const receipt = requireOperationReceipt(operation.data() ?? {}, { teamId, actorUserId: actor.uid, kind: AWARD_OPERATION_KIND });
      if (receipt.awardId !== awardId) throw new HttpsError('failed-precondition', 'This operation ID belongs to a different award.');
      return Number(receipt.version);
    }
    if (teamProgram(team.data()) !== 'ftc') throw new HttpsError('failed-precondition', 'Awards are tracked for FIRST Tech Challenge teams only.');
    const nextVersion = nextAwardVersion(award.data()?.version, input.expectedVersion);
    const now = FieldValue.serverTimestamp();
    transaction.set(awardRef, {
      id: awardRef.id,
      teamId,
      awardId,
      summary,
      metrics,
      version: nextVersion,
      createdBy: award.data()?.createdBy ?? actor.uid,
      createdAt: award.data()?.createdAt ?? now,
      updatedBy: actor.uid,
      updatedAt: now
    });
    transaction.set(operationRef, { teamId, createdBy: actor.uid, kind: AWARD_OPERATION_KIND, awardId, version: nextVersion, createdAt: now });
    transaction.set(db.collection('auditEvents').doc(), auditRecord({
      type: 'administrative.action',
      actorUserId: actor.uid,
      teamId,
      targetResource: `teamAwards/${awardRef.id}`,
      metadata: { action: 'award.updated' }
    }));
    return nextVersion;
  });
  return { awardId, version };
};
