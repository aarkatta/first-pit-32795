#!/usr/bin/env node
/**
 * Load a team's award results from a JSON file into its Awards page
 * (`teamAwards/{teamId}_{awardId}`, written in the app by `updateTeamAward`).
 *
 * It only fills in awards the team has not saved yet. An award that already has
 * a record is skipped, never overwritten, so running this twice is safe. The
 * new records and one `administrative.action` audit event go in one commit.
 * The team must already be FTC (`scripts/set-team-program.mjs`).
 *
 * Auth uses the caller's gcloud access token — no service-account key needed:
 *   gcloud auth login          # once, as an owner/editor of the project
 *
 * With FIRESTORE_EMULATOR_HOST set, it talks to the local emulator instead, as
 * its owner (rules bypassed, no gcloud needed).
 *
 * Usage (dry run by default; nothing is written without --apply):
 *   node scripts/seed-team-awards.mjs --project first-pit-32795 --team "My team" --file results.json
 *   node scripts/seed-team-awards.mjs --project first-pit-32795 --team "My team" --file results.json --apply
 *
 * Options:
 *   --team <name>          team name, exactly as shown in the app
 *   --team-id <id>         the team's document ID, instead of --team
 *   --file <path>          the results: { "awards": [{ awardId, summary, metrics }] }
 *   --actor-email <email>  coach recorded as the author (default: the team's
 *                          creator); must be an active coach or team leader
 *   --apply                write the records
 */

import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const projectId = value('project');
const teamName = value('team');
const teamIdArg = value('team-id');
const file = value('file');
const actorEmail = value('actor-email');
const apply = flag('apply');

if (!projectId || (!teamName && !teamIdArg) || !file) {
  console.error('Usage: node scripts/seed-team-awards.mjs --project <id> (--team <name> | --team-id <id>) --file <path> [--actor-email <email>] [--apply]');
  process.exit(1);
}

const root = `projects/${projectId}/databases/(default)/documents`;
const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
const base = emulatorHost ? `http://${emulatorHost}/v1/${root}` : `https://firestore.googleapis.com/v1/${root}`;
let headers;

async function accessToken() {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { stdout } = await promisify(execFile)('gcloud', ['auth', 'print-access-token']);
  return stdout.trim();
}

async function request(url, init = {}) {
  const response = await fetch(url, { ...init, headers });
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${url} → ${response.status}\n${(await response.text()).slice(0, 500)}`);
  return response.json();
}

/** Firestore REST `fields` → a plain object (strings, numbers, booleans, null are enough here). */
function decode(fields = {}) {
  return Object.fromEntries(Object.entries(fields).map(([key, field]) => {
    if ('stringValue' in field) return [key, field.stringValue];
    if ('booleanValue' in field) return [key, field.booleanValue];
    if ('integerValue' in field) return [key, Number(field.integerValue)];
    if ('nullValue' in field) return [key, null];
    return [key, undefined];
  }));
}

const docId = (name) => name.slice(name.lastIndexOf('/') + 1);

/** Equality-only query over one collection. */
async function query(collectionId, equals) {
  const filters = Object.entries(equals).map(([path, stringValue]) => ({
    fieldFilter: { field: { fieldPath: path }, op: 'EQUAL', value: { stringValue } }
  }));
  const where = filters.length === 1 ? filters[0] : { compositeFilter: { op: 'AND', filters } };
  const rows = await request(`${base}:runQuery`, {
    method: 'POST',
    body: JSON.stringify({ structuredQuery: { from: [{ collectionId }], where, limit: 200 } })
  });
  return rows.filter((row) => row.document).map((row) => ({
    id: docId(row.document.name),
    name: row.document.name,
    updateTime: row.document.updateTime,
    data: decode(row.document.fields)
  }));
}

async function getDoc(path) {
  const response = await fetch(`${base}/${path}`, { headers });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GET ${path} → ${response.status}`);
  const doc = await response.json();
  return { id: docId(doc.name), name: doc.name, updateTime: doc.updateTime, data: decode(doc.fields) };
}

async function resolveTeam() {
  if (teamIdArg) {
    const team = await getDoc(`teams/${teamIdArg}`);
    if (!team) throw new Error(`No team with ID ${teamIdArg}.`);
    return team;
  }
  const teams = await query('teams', { name: teamName });
  if (teams.length === 1) return teams[0];
  if (teams.length === 0) throw new Error(`No team named "${teamName}". Check the spelling, or pass --team-id.`);
  throw new Error(`${teams.length} teams are named "${teamName}" (${teams.map((t) => t.id).join(', ')}). Pass --team-id.`);
}

async function resolveActor(team) {
  let uid = team.data.createdBy;
  if (actorEmail) {
    const users = await query('users', { email: actorEmail });
    if (users.length !== 1) throw new Error(`Expected one user with email ${actorEmail}, found ${users.length}.`);
    uid = users[0].id;
  }
  if (!uid) throw new Error('The team has no creator on record. Pass --actor-email.');
  const membership = await getDoc(`memberships/${team.id}_${uid}`);
  const isActiveAdmin = membership?.data.status === 'active' && ['coach', 'teamLeader'].includes(membership.data.role);
  if (!isActiveAdmin) throw new Error(`${actorEmail ?? uid} is not an active coach on this team. Pass --actor-email for one who is.`);
  const user = await getDoc(`users/${uid}`);
  return { uid, label: user?.data.displayName ?? user?.data.email ?? uid };
}

function autoId() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from(randomBytes(20), (byte) => alphabet[byte % alphabet.length]).join('');
}

const serverTime = (fieldPath) => ({ fieldPath, setToServerValue: 'REQUEST_TIME' });

const string = (stringValue) => ({ stringValue });

function writesFor(team, actorUid, awards) {
  return [
    ...awards.map((award) => {
      const id = `${team.id}_${award.awardId}`;
      return {
        update: {
          name: `${root}/teamAwards/${id}`,
          fields: {
            id: string(id),
            teamId: string(team.id),
            awardId: string(award.awardId),
            summary: string(award.summary),
            metrics: {
              arrayValue: {
                values: award.metrics.map((metric) => ({
                  mapValue: {
                    fields: {
                      id: string(metric.id),
                      label: string(metric.label),
                      current: string(metric.current),
                      target: string(metric.target),
                      achieved: { booleanValue: metric.achieved }
                    }
                  }
                }))
              }
            },
            version: { integerValue: '1' },
            createdBy: string(actorUid),
            updatedBy: string(actorUid)
          }
        },
        updateTransforms: [serverTime('createdAt'), serverTime('updatedAt')],
        // Someone saving the award in the app first fails the commit instead of losing their work.
        currentDocument: { exists: false }
      };
    }),
    {
      update: {
        name: `${root}/auditEvents/${autoId()}`,
        fields: {
          type: string('administrative.action'),
          actorUserId: string(actorUid),
          teamId: string(team.id),
          targetResource: string(`teams/${team.id}`),
          metadata: { mapValue: { fields: { action: string('award.seeded') } } }
        }
      },
      updateTransforms: [serverTime('createdAt')],
      currentDocument: { exists: false }
    }
  ];
}

async function run() {
  const { awards } = JSON.parse(readFileSync(file, 'utf8'));
  // The emulator treats the bearer token "owner" as an admin.
  headers = { Authorization: `Bearer ${emulatorHost ? 'owner' : await accessToken()}`, 'Content-Type': 'application/json' };

  const team = await resolveTeam();
  console.log(`Team: ${team.data.name} (${team.id}) in ${projectId}${emulatorHost ? ` on the emulator at ${emulatorHost}` : ''}`);
  if (team.data.program !== 'ftc') throw new Error('This team is not FTC, so it has no Awards page. Run scripts/set-team-program.mjs first.');

  const missing = [];
  for (const award of awards) {
    const existing = await getDoc(`teamAwards/${team.id}_${award.awardId}`);
    console.log(`  ${award.awardId.padEnd(10)} ${existing ? 'already saved; skipped' : `${award.metrics.length} results to add`}`);
    if (!existing) missing.push(award);
  }
  if (!missing.length) {
    console.log('\nEvery award already has a record. Nothing to do.');
    return;
  }

  const actor = await resolveActor(team);
  console.log(`\nAuthor: ${actor.label} (${actor.uid})`);
  if (!apply) {
    console.log(`\nDry run — nothing written. Re-run with --apply to add ${missing.length} award(s).`);
    return;
  }
  await request(`${base}:commit`, { method: 'POST', body: JSON.stringify({ writes: writesFor(team, actor.uid, missing) }) });
  console.log(`\nDone: added ${missing.length} award(s) to ${team.data.name}.`);
}

run().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
