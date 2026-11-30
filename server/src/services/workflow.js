/**
 * The approval chain — the one piece of logic this product exists for.
 *
 *   open ──submit──▶ submitted ──verify──▶ approved
 *                        │
 *                        └──── return ────▶ back to open, with a reason
 *
 * Approval used to be a third gate the CEO opened separately — submitted,
 * then verified by the manager, then approved by the CEO. It is not any
 * more: checking a task (`/tasks/:id/verify`) *is* the sign-off now, in one
 * move, by whoever checks it — the manager, almost always. The `verified`
 * status and the `verified_*`/`approved_*` columns are still there, both
 * written together by that one move, because "who checked it" and "who
 * signed it off" are still two questions worth answering even when one
 * person answers both at once — and because a database that predates this
 * change may still have a task sitting at `verified` (db/index.js migrates
 * those straight to `approved` on boot; see `migrateApprovalToManager`
 * there). The CEO keeps seeing everything and can leave a comment on any of
 * it (see the notes log in routes/tasks.js), but no longer holds up a task
 * that is otherwise finished.
 *
 * Same rule as ever underneath (nobody signs off their own work). The only
 * change for the Vercel/Turso edition: every function that queries the
 * database is `async` now, which cascades to `actionsFor` (it calls
 * `canCheck`) and therefore to every route that shapes a task — those all
 * `await actionsFor(...)` now instead of calling it plain.
 */
import { db, nowSql, today } from '../db/index.js';

export const STATUSES = ['open', 'submitted', 'verified', 'approved', 'cancelled'];

export const STATUS_LABEL = {
  open: 'Open',
  submitted: 'Submitted for completion',
  // Kept only for a task a pre-migration database still has sitting here —
  // see the note above. Nothing written after this change leaves a task at
  // this status; the check completes it.
  verified: 'Checked — awaiting sign-off',
  approved: 'Approved',
  cancelled: 'Cancelled',
};

export const WAITING_ON = {
  open: 'the owner',
  submitted: 'the manager to check',
  verified: 'the manager to finish signing off',
  approved: 'nobody — signed off',
  cancelled: 'nobody — cancelled',
};

export const OPEN_STATUSES = ['open', 'submitted', 'verified'];

export const isLive = (t) => OPEN_STATUSES.includes(t.status);

export function daysToDue(iso) {
  if (!iso) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const [ty, tm, td] = today().split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(ty, tm - 1, td)) / 86_400_000);
}

export function overdueState(t) {
  const days = daysToDue(t.completion_date);
  if (!isLive(t) || days === null || days >= 0) return { overdue: false, days, lateSide: null };
  return {
    overdue: true,
    days,
    lateSide: t.status === 'open' ? 'owner' : t.status === 'submitted' ? 'verifier' : 'approver',
  };
}

/** Is there a manager, other than this task's owner, who could check it? */
export async function hasOtherChecker(ownerId) {
  const row = await db
    .prepare(`SELECT COUNT(*) AS c FROM users WHERE is_active = 1 AND role = 'admin' AND id <> ?`)
    .get(ownerId);
  return row.c > 0;
}

/** Whether this person may check this particular task. */
export async function canCheck(task, user, can) {
  if (task.owner_id === user.id) return false;
  if (!can(user, 'tasks.verify')) return false;
  if (user.role === 'ceo') return hasOtherChecker(task.owner_id).then((v) => !v);
  return true;
}

/**
 * What this user may do to this task right now. `await`ed by every caller —
 * it now touches the database (via `canCheck`) instead of being pure.
 */
export async function actionsFor(task, user, can) {
  const isOwner = task.owner_id === user.id;
  const isCreator = task.created_by === user.id;
  const live = isLive(task);
  const [verifyOk, approveOk] = await Promise.all([
    task.status === 'submitted' ? canCheck(task, user, can) : Promise.resolve(false),
    Promise.resolve(task.status === 'verified' && !isOwner && can(user, 'tasks.approve')),
  ]);
  const returnOk =
    (task.status === 'submitted' && (await canCheck(task, user, can))) ||
    (task.status === 'verified' && !isOwner && can(user, 'tasks.approve'));

  return {
    canSubmit: live && isOwner && task.status === 'open',
    canVerify: verifyOk,
    canApprove: approveOk,
    canReturn: returnOk,
    canEdit: live && can(user, 'tasks.edit'),
    // A team member holds no general `tasks.edit`, but a task they both own
    // *and* created — one they made for themselves, via `tasks.create_own` —
    // is theirs to fix a typo or push the date on. This never reaches to a
    // task somebody else assigned them: `isCreator` is what keeps the two
    // apart, and it never grants reassignment (that stays `tasks.assign`).
    canEditOwn: live && !can(user, 'tasks.edit') && isOwner && isCreator && can(user, 'tasks.create_own'),
    canReassign: live && can(user, 'tasks.assign'),
    canCancel: live && can(user, 'tasks.cancel'),
    canReopen: task.status === 'approved' && can(user, 'tasks.reopen'),
    canAttach: live && (isOwner || isCreator || can(user, 'tasks.edit')),
    canDeleteOthersAttachments: can(user, 'tasks.edit'),
  };
}

/** Append to the history. Never updates, never deletes. */
export async function record({ taskId, actorId, action, from = null, to = null, note = null }, execDb = db) {
  await execDb
    .prepare(
      `INSERT INTO task_events (task_id, actor_id, action, from_status, to_status, note, created_at)
       VALUES (?,?,?,?,?,?,?)`
    )
    .run(taskId, actorId, action, from, to, note || null, nowSql());
}

export async function history(taskId) {
  const rows = await db
    .prepare(
      `SELECT e.*, u.name AS actor_name, u.role AS actor_role
         FROM task_events e JOIN users u ON u.id = e.actor_id
        WHERE e.task_id = ? ORDER BY e.created_at, e.id`
    )
    .all(taskId);
  return rows.map((e) => ({
    id: e.id,
    action: e.action,
    fromStatus: e.from_status,
    toStatus: e.to_status,
    note: e.note,
    actorName: e.actor_name,
    actorRole: e.actor_role,
    createdAt: e.created_at,
  }));
}
