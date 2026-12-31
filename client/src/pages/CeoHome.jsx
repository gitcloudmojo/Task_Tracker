/**
 * The CEO's Home: everything in one place, in plain words.
 *
 * One list holds every task — the ones he gave to other people, his own, what
 * is late and what is waiting for a manager's check — and a row of filters
 * above it narrows that list. A switch regroups the same list by person. There
 * are no tabs, side panels or label tables here; the label view lives on
 * All tasks.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import Layout from '../components/Layout.jsx';
import TaskModal from '../components/TaskModal.jsx';
import KpiStrip from '../components/KpiStrip.jsx';
import { Empty, ErrorBanner, Segmented } from '../components/ui.jsx';
import { dateLabel, initialsOf } from '../lib/format.js';

const WEEK_MS = 7 * 864e5;

const isLive = (t) => t.status === 'open' || t.status === 'submitted' || t.status === 'verified';
const isCheck = (t) => t.status === 'submitted' || t.status === 'verified';
// Late means the work itself is late. A task already handed in and sitting
// past its date with a manager is "waiting for check", not the owner's fault.
const isLate = (t) => t.status === 'open' && t.isOverdue;

function whenLabel(t) {
  if (t.status === 'approved') return { text: 'signed off', late: false };
  const d = t.daysToDue;
  if (d === null || d === undefined) return { text: '', late: false };
  if (d < 0) return { text: `${-d}d late`, late: t.status === 'open' };
  if (d === 0) return { text: 'due today', late: false };
  if (d === 1) return { text: 'due tomorrow', late: false };
  return { text: `in ${d}d`, late: false };
}

const STATUS_WORDS = {
  open: ['To do', ''],
  submitted: ['Waiting for check', 'check'],
  verified: ['Waiting for check', 'check'],
  approved: ['Done', 'done'],
};

function Row({ t, me, showWho }) {
  const own = t.ownerId === me.id;
  const when = whenLabel(t);
  const [word, tone] = STATUS_WORDS[t.status] || STATUS_WORDS.open;
  return (
    <Link to={`/tasks/${t.id}`} className={`ceo-row${isLate(t) ? ' late' : ''}${showWho ? '' : ' no-who'}`}>
      <div className="ceo-main">
        <div className="ceo-name">
          {t.name}
          {showWho && (own || t.createdById === me.id) && (
            <span className={`ceo-tag${own ? ' own' : ''}`}>{own ? 'Yours' : 'Assigned by you'}</span>
          )}
        </div>
        <div className="ceo-client">{t.clientName}</div>
      </div>
      {showWho && (
        <div className="ceo-who">
          <span className={`ceo-av${own ? ' me' : ''}`}>{initialsOf(own ? me.name : t.ownerName)}</span>
          <span className="ceo-who-name">{own ? 'You' : t.ownerName}</span>
        </div>
      )}
      <div className={`ceo-when${when.late ? ' late' : ''}`}>
        <div className="d">{t.completionDate ? dateLabel(t.completionDate) : ''}</div>
        <div className="l">{when.text}</div>
      </div>
      <div className={`ceo-st ${tone}`}>{word}</div>
    </Link>
  );
}

export default function CeoHome() {
  const { user } = useAuth();
  const [tasks, setTasks] = useState(null);
  const [people, setPeople] = useState([]);
  const [clients, setClients] = useState([]);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('all');
  const [view, setView] = useState('list');
  const [q, setQ] = useState('');
  const [closed, setClosed] = useState(() => new Set());
  const [creating, setCreating] = useState(false);

  const load = () => {
    api
      .get('/tasks?limit=500')
      .then((d) => setTasks(d.tasks))
      .catch(setError);
    api.get('/users').then((d) => setPeople(d.users)).catch(() => {});
    api.get('/tasks/clients').then((d) => setClients(d.clients)).catch(() => {});
  };
  useEffect(load, []);

  // Open work, plus whatever was signed off in the last week — enough to see
  // what just got finished, without every old task ever approved.
  const pool = useMemo(() => {
    if (!tasks) return [];
    const cutoff = Date.now() - WEEK_MS;
    return tasks.filter((t) => {
      if (isLive(t)) return true;
      if (t.status !== 'approved' || !t.approvedAt) return false;
      return new Date(String(t.approvedAt).replace(' ', 'T') + (String(t.approvedAt).includes('Z') ? '' : 'Z')).getTime() >= cutoff;
    });
  }, [tasks]);

  if (error && !tasks) {
    return (
      <Layout title="Home">
        <ErrorBanner error={error} />
      </Layout>
    );
  }
  if (!tasks) {
    return (
      <Layout title="Home">
        <Empty>Loading…</Empty>
      </Layout>
    );
  }

  const mineOf = (t) => t.ownerId === user.id;
  const FILTERS = [
    { key: 'all', label: 'Everything', fn: () => true },
    // Everything owned by somebody else — whether he, a manager or an import
    // created it. Tasks he created himself also carry an "Assigned by you" tag.
    { key: 'team', label: 'Team', fn: (t) => !mineOf(t) },
    { key: 'mine', label: 'Mine', fn: mineOf },
    { key: 'late', label: 'Late', fn: isLate, tone: 'late' },
    { key: 'check', label: 'Waiting for check', fn: isCheck },
  ];
  const active = FILTERS.find((f) => f.key === filter);
  const needle = q.trim().toLowerCase();

  const rank = { open: 1, submitted: 0, verified: 0, approved: 2 };
  const rows = pool
    .filter(active.fn)
    .filter((t) => !needle || `${t.name} ${t.clientName} ${t.ownerName}`.toLowerCase().includes(needle))
    // Late first, then waiting for check, then the rest by date; done last.
    .sort(
      (a, b) =>
        Number(isLate(b)) - Number(isLate(a)) ||
        rank[a.status] - rank[b.status] ||
        String(a.completionDate).localeCompare(String(b.completionDate))
    );

  const live = pool.filter(isLive);
  const lateN = pool.filter(isLate).length;
  const checkN = pool.filter(isCheck).length;
  const doneN = pool.filter((t) => t.status === 'approved').length;
  const mineLive = live.filter(mineOf);
  const mineLate = mineLive.filter(isLate).length;

  const kpis = [
    { label: 'Open', value: live.length },
    { label: 'Late', value: lateN, tone: lateN > 0 ? 'late' : '' },
    { label: 'Waiting for check', value: checkN, tone: 'check' },
    { label: 'Done this week', value: doneN },
  ];

  const groups = [];
  if (view === 'person') {
    const m = new Map();
    for (const t of rows) {
      const key = t.ownerId;
      if (!m.has(key)) m.set(key, { id: key, name: t.ownerName, tasks: [] });
      m.get(key).tasks.push(t);
    }
    groups.push(
      ...[...m.values()].sort(
        (a, b) =>
          Number(b.id === user.id) - Number(a.id === user.id) ||
          b.tasks.filter(isLate).length - a.tasks.filter(isLate).length ||
          b.tasks.length - a.tasks.length
      )
    );
  }

  const toggle = (id) =>
    setClosed((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  return (
    <Layout
      title={`Good day, ${user.name.split(' ')[0]}`}
      subtitle={
        <>
          <div>
            {lateN} late across the team · {checkN} waiting on a manager’s check
          </div>
          <KpiStrip items={kpis} />
        </>
      }
      actions={
        <button className="btn primary" onClick={() => setCreating(true)}>
          + New task
        </button>
      }
    >
      <div className="stack">
        <ErrorBanner error={error} />

        <div className="ceo-need">
          <span>
            <b>Your own list:</b> {mineLive.length} open
            {mineLate ? `, ${mineLate} late` : ', none late'}.
          </span>
          <button type="button" className="link-btn" onClick={() => setFilter('mine')}>
            Show mine →
          </button>
        </div>

        <div className="ceo-bar">
          <div className="ceo-chips" role="group" aria-label="Show">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                aria-pressed={filter === f.key}
                className={`ceo-chip${f.tone ? ` ${f.tone}` : ''}${filter === f.key ? ' on' : ''}`}
                onClick={() => setFilter(f.key)}
              >
                {f.label}
                <span className="n">{pool.filter(f.fn).length}</span>
              </button>
            ))}
          </div>
          <div className="ceo-right">
            <input
              type="search"
              className="ceo-search"
              placeholder="Search task, client or person…"
              aria-label="Search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <Segmented
              value={view}
              onChange={setView}
              ariaLabel="Layout"
              options={[
                { value: 'list', label: 'One list' },
                { value: 'person', label: 'By person' },
              ]}
            />
          </div>
        </div>

        <div className="card ceo-card">
          {rows.length === 0 ? (
            <Empty>Nothing here.</Empty>
          ) : view === 'list' ? (
            rows.map((t) => <Row key={t.id} t={t} me={user} showWho />)
          ) : (
            groups.map((g) => {
              const open = !closed.has(g.id);
              const late = g.tasks.filter(isLate).length;
              const chk = g.tasks.filter(isCheck).length;
              const liveN = g.tasks.filter(isLive).length;
              return (
                <div key={g.id} className="ceo-grp">
                  <button type="button" className="ceo-grp-h" aria-expanded={open} onClick={() => toggle(g.id)}>
                    <span className={`ceo-chev${open ? '' : ' shut'}`} aria-hidden="true">▾</span>
                    <span className={`ceo-av${g.id === user.id ? ' me' : ''}`}>{initialsOf(g.name)}</span>
                    <span className="ceo-grp-name">{g.id === user.id ? 'You' : g.name}</span>
                    <span className="ceo-grp-meta">
                      <span>
                        <b>{liveN}</b> open
                      </span>
                      {late > 0 && (
                        <span className="l">
                          <b>{late}</b> late
                        </span>
                      )}
                      {chk > 0 && (
                        <span className="c">
                          <b>{chk}</b> to check
                        </span>
                      )}
                    </span>
                  </button>
                  {open && g.tasks.map((t) => <Row key={t.id} t={t} me={user} showWho={false} />)}
                </div>
              );
            })
          )}
        </div>

        <div className="footnote">
          Showing {rows.length} of {pool.length} tasks
          <Link className="footnote-link" to="/tasks">
            See all tasks →
          </Link>
        </div>
      </div>

      {creating && (
        <TaskModal people={people} clients={clients} onClose={() => setCreating(false)} onSaved={load} />
      )}
    </Layout>
  );
}
