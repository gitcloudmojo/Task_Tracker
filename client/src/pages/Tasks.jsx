/**
 * All tasks — the one screen that holds the numbers, the filters and the
 * breakdowns, so Home does not have to.
 *
 * The summary is a sentence rather than a wall of tiles. The filters are the
 * five questions people actually ask, as one row of chips. The breakdown that
 * used to be its own Reports page is a panel at the bottom, closed until
 * somebody wants it.
 */
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, qs } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import KpiStrip, { kpiItems } from '../components/KpiStrip.jsx';
import Layout from '../components/Layout.jsx';
import TaskRow from '../components/TaskRow.jsx';
import TaskModal from '../components/TaskModal.jsx';
import ImportTasksModal from '../components/ImportTasksModal.jsx';
import { Card, Empty, ErrorBanner, Badge, Segmented, StageBar } from '../components/ui.jsx';

const VIEWS = [
  { value: 'live', label: 'Live' },
  { value: 'overdue', label: 'Late' },
  { value: 'submitted', label: 'To check' },
  // 'verified' is the status a pre-migration database could still have a
  // task sitting at — see server/src/services/workflow.js. Kept as a filter
  // in case there is ever one to find, worded for what it actually is now.
  { value: 'verified', label: 'Awaiting sign-off' },
  { value: 'approved', label: 'Approved' },
  { value: 'all', label: 'All' },
];

const GROUPS = [
  { key: 'byPerson', label: 'By person' },
  { key: 'byClient', label: 'By client' },
  { key: 'byTeam', label: 'By team' },
  { key: 'byLabel', label: 'By label' },
];

export default function Tasks() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [tasks, setTasks] = useState([]);
  const [dash, setDash] = useState(null);
  const [people, setPeople] = useState([]);
  const [clients, setClients] = useState([]);
  const [labels, setLabels] = useState([]);
  const [error, setError] = useState(null);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const [group, setGroup] = useState('byPerson');

  const [view, setView] = useState(params.get('view') || 'live');
  const [owner, setOwner] = useState(params.get('owner') || '');
  const [client, setClient] = useState('');
  const [label, setLabel] = useState(params.get('label') || '');
  // 'yes' = only what repeating schedules made, 'no' = only one-offs, or one schedule's id.
  const [recurring, setRecurring] = useState(params.get('recurring') || '');
  const [search, setSearch] = useState('');

  const load = () => {
    const q = { limit: 300 };
    if (view === 'live') q.open = 'true';
    else if (view === 'overdue') {
      q.open = 'true';
      q.overdue = 'true';
    } else if (view !== 'all') q.status = view;
    if (owner) q.ownerId = owner;
    if (client) q.client = client;
    if (label) q.label = label;
    if (recurring) q.recurring = recurring;
    if (search) q.q = search;
    api
      .get(`/tasks${qs(q)}`)
      .then((d) => setTasks(d.tasks))
      .catch(setError);
    api.get('/dashboard').then(setDash).catch(() => {});
  };

  useEffect(load, [view, owner, client, label, recurring]);

  useEffect(() => {
    const id = setTimeout(load, 250);
    return () => clearTimeout(id);
  }, [search]);

  useEffect(() => {
    api.get('/users').then((d) => setPeople(d.users)).catch(() => {});
    api.get('/tasks/clients').then((d) => setClients(d.clients)).catch(() => {});
    api.get('/labels').then((d) => setLabels(d.labels)).catch(() => {});
  }, []);

  useEffect(() => {
    const next = new URLSearchParams(params);
    if (view === 'live') next.delete('view');
    else next.set('view', view);
    if (owner) next.set('owner', owner);
    else next.delete('owner');
    if (label) next.set('label', label);
    else next.delete('label');
    if (recurring) next.set('recurring', recurring);
    else next.delete('recurring');
    setParams(next, { replace: true });
  }, [view, owner, label, recurring]);

  const t = dash?.totals;
  const rows = dash?.[group] || [];

  return (
    <Layout
      title="All tasks"
      subtitle={dash ? <KpiStrip items={kpiItems(dash)} /> : undefined}
      actions={
        <>
          {can('tasks.create') && (
            <button className="btn ghost" onClick={() => setImporting(true)}>
              Import from Excel
            </button>
          )}
          {(can('tasks.create') || can('tasks.create_own')) && (
            <button className="btn primary" onClick={() => setCreating(true)}>
              + New task
            </button>
          )}
        </>
      }
    >
      <div className="stack">
        <ErrorBanner error={error} />

        <div className="row wrap">
          <div className="seg-scroll">
            <Segmented value={view} onChange={setView} options={VIEWS} />
          </div>
          {can('tasks.view_all') && (
            <select value={owner} onChange={(e) => setOwner(e.target.value)} style={{ maxWidth: 200 }}>
              <option value="">Anybody</option>
              {people
                .filter((p) => p.isActive)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          )}
          <select value={client} onChange={(e) => setClient(e.target.value)} style={{ maxWidth: 200 }}>
            <option value="">Any client</option>
            {clients.map((c) => (
              <option key={c.name} value={c.name}>
                {c.name} ({c.tasks})
              </option>
            ))}
          </select>
          {/* The CEO's way in to "everything under one label, whoever it's
              assigned to" — the same click a row in Home's "By label" panel
              makes, landing here with this already set. */}
          {labels.length > 0 && (
            <select value={label} onChange={(e) => setLabel(e.target.value)} style={{ maxWidth: 200 }}>
              <option value="">Any label</option>
              {labels.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} ({l.taskCount})
                </option>
              ))}
              <option value="none">No label</option>
            </select>
          )}
          <select value={recurring} onChange={(e) => setRecurring(e.target.value)} style={{ maxWidth: 170 }}>
            <option value="">All tasks</option>
            <option value="yes">↻ Repeating only</option>
            <option value="no">One-off only</option>
            {/* Arrived here from a schedule's "tasks so far" link — a single
                schedule's id. Say so rather than showing a blank select. */}
            {/^\d+$/.test(recurring) && <option value={recurring}>One repeating task</option>}
          </select>
          <input
            type="text"
            placeholder="Search name, client or notes…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ maxWidth: 240 }}
          />
        </div>

        <Card>
          {tasks.length === 0 ? (
            <Empty>{view === 'overdue' ? 'Nothing is late.' : 'Nothing matches that.'}</Empty>
          ) : (
            <div className="t-list">
              {tasks.map((task) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  showStatus
                  actionable
                  onChanged={load}
                  onError={setError}
                />
              ))}
            </div>
          )}
        </Card>

        {/* What used to be the Reports page. Closed by default: it answers a
            question people ask weekly, not daily. */}
        {rows.length > 0 && (
          <Card
            title="Breakdown"
            collapsible
            defaultCollapsed
            id="tasks-breakdown"
            action={
              <div className="seg-scroll">
                <Segmented
                  value={group}
                  onChange={setGroup}
                  options={GROUPS.map((g) => ({ value: g.key, label: g.label }))}
                />
              </div>
            }
          >
            <div className="table-scroll">
              <table className="data">
                <thead>
                  <tr>
                    <th>{GROUPS.find((g) => g.key === group)?.label.replace('By ', '')}</th>
                    <th className="num">Live</th>
                    <th style={{ width: 190 }}>Sitting where</th>
                    <th className="num">Late</th>
                    <th className="num">To check</th>
                    <th className="num">To approve</th>
                    <th className="num">Approved</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key}>
                      <td className="strong">{r.key}</td>
                      <td className="num">{r.live}</td>
                      <td>
                        <StageBar
                          live={r.live}
                          toCheck={r.awaitingReview}
                          toApprove={r.awaitingApproval}
                          title={`${r.live} live: ${r.live - r.awaitingReview - r.awaitingApproval} being worked on, ${r.awaitingReview} to check, ${r.awaitingApproval} to approve`}
                        />
                      </td>
                      <td className="num">
                        {r.overdue ? <Badge tone="critical">{r.overdue}</Badge> : <span className="muted">0</span>}
                      </td>
                      <td className="num">
                        {r.awaitingReview ? <Badge tone="accent">{r.awaitingReview}</Badge> : <span className="muted">0</span>}
                      </td>
                      <td className="num">
                        {r.awaitingApproval ? <Badge tone="warning">{r.awaitingApproval}</Badge> : <span className="muted">0</span>}
                      </td>
                      <td className="num muted">{r.approved}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* The bar is only readable with the key, so they live together. */}
            <div className="bar-key" style={{ marginTop: 12 }}>
              <span>
                <i className="working" /> being worked on
              </span>
              <span>
                <i className="checking" /> waiting to be checked
              </span>
              <span>
                <i className="approving" /> waiting for approval
              </span>
            </div>
          </Card>
        )}
      </div>

      {creating && (
        <TaskModal people={people} clients={clients} onClose={() => setCreating(false)} onSaved={load} />
      )}

      {importing && (
        <ImportTasksModal onClose={() => setImporting(false)} onImported={load} />
      )}
    </Layout>
  );
}
