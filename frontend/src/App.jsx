import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, countOf, isOpen, seatsLeft } from './api.js';

const userLabel = (user) => user?.email || user?.id || 'Profile';
const timeLabel = (value) => {
  if (!value) return '---';
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};
const Icon = ({ children }) => <span className="material-symbols-outlined" aria-hidden="true">{children}</span>;

function Metric({ icon, title, value, note }) {
  return <article className="metric"><div><span className="mono">{title}</span><Icon>{icon}</Icon></div><strong>{value}</strong><p>{note}</p></article>;
}
function Empty({ title, text }) {
  return <div className="empty"><Icon>event_busy</Icon><strong>{title}</strong><span>{text}</span></div>;
}

export default function App() {
  const [role, setRole] = useState('student');
  const [events, setEvents] = useState([]);
  const [users, setUsers] = useState([]);
  const [studentId, setStudentId] = useState(localStorage.getItem('cc-student') || '');
  const [organizerId, setOrganizerId] = useState(localStorage.getItem('cc-organizer') || '');
  const [registrations, setRegistrations] = useState([]);
  const [roster, setRoster] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState('');
  const [filter, setFilter] = useState('all');
  const [form, setForm] = useState({ title: '', capacity: '40' });
  const [editing, setEditing] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const students = useMemo(() => users.filter((user) => user.role === 'student'), [users]);
  const organizers = useMemo(() => users.filter((user) => user.role === 'organizer'), [users]);
  const managed = useMemo(() => events.filter((event) => !organizerId || event.organizer_id === organizerId), [events, organizerId]);
  const selectedEvent = events.find((event) => event.id === selectedEventId);
  const openEvents = events.filter(isOpen);
  const displayed = events.filter((event) => filter === 'all' || (filter === 'open' ? isOpen(event) : !isOpen(event)));
  const registeredIds = useMemo(() => new Set(registrations.map((row) => row.event_id)), [registrations]);

  const refresh = useCallback(async (quiet = false) => {
    if (!quiet) setSyncing(true);
    try {
      const [nextEvents, nextUsers] = await Promise.all([api('/api/events'), api('/api/users')]);
      setEvents(Array.isArray(nextEvents) ? nextEvents : []);
      setUsers(Array.isArray(nextUsers) ? nextUsers : []);
      setError('');
    } catch (err) {
      setError(err.message || 'Could not load live CampusConnect data.');
    } finally { setLoading(false); setSyncing(false); }
  }, []);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') refresh(true);
    }, 12000);
    const onFocus = () => refresh(true);
    window.addEventListener('focus', onFocus);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, [refresh]);

  useEffect(() => { if (!studentId && students[0]) setStudentId(students[0].id); }, [studentId, students]);
  useEffect(() => { if (!organizerId && organizers[0]) setOrganizerId(organizers[0].id); }, [organizerId, organizers]);
  useEffect(() => { localStorage.setItem('cc-student', studentId); }, [studentId]);
  useEffect(() => { localStorage.setItem('cc-organizer', organizerId); }, [organizerId]);

  useEffect(() => {
    let live = true;
    const load = async () => {
      if (!studentId) { setRegistrations([]); return; }
      try {
        const rows = await api('/api/me/registrations?user_id=' + encodeURIComponent(studentId));
        if (live) setRegistrations(Array.isArray(rows) ? rows : []);
      } catch (err) { if (live) setError(err.message); }
    };
    load();
    const timer = window.setInterval(load, 12000);
    return () => { live = false; window.clearInterval(timer); };
  }, [studentId]);

  useEffect(() => {
    let live = true;
    const load = async () => {
      if (!selectedEventId) { setRoster([]); return; }
      try {
        const rows = await api('/api/events/' + encodeURIComponent(selectedEventId) + '/registrations');
        if (live) setRoster(Array.isArray(rows) ? rows : []);
      } catch (err) { if (live) setError(err.message); }
    };
    load();
    const timer = window.setInterval(load, 12000);
    return () => { live = false; window.clearInterval(timer); };
  }, [selectedEventId]);

  useEffect(() => {
    if (selectedEventId && events.some((event) => event.id === selectedEventId)) return;
    setSelectedEventId(managed[0]?.id || events[0]?.id || '');
  }, [events, managed, selectedEventId]);

  const say = (text) => { setNotice(text); window.setTimeout(() => setNotice(''), 3200); };
  async function perform(key, action, success) {
    setBusy(key); setError('');
    try { await action(); await refresh(true); say(success); return true; }
    catch (err) { setError(err.message || 'The request could not be completed.'); return false; }
    finally { setBusy(''); }
  }
  async function reloadMine() {
    if (!studentId) return;
    const rows = await api('/api/me/registrations?user_id=' + encodeURIComponent(studentId));
    setRegistrations(Array.isArray(rows) ? rows : []);
  }
  async function register(event) {
    if (!studentId) return setError('Choose a student profile before reserving a seat.');
    const ok = await perform('registration', () => api('/api/registrations', {
      method: 'POST', body: JSON.stringify({ event_id: event.id, user_id: studentId }),
    }), 'Seat reserved.');
    if (ok) await reloadMine();
  }
  async function deregister(eventId) {
    const ok = await perform('cancel', () => api('/api/registrations', {
      method: 'DELETE', body: JSON.stringify({ event_id: eventId, user_id: studentId }),
    }), 'Registration canceled. The seat is available again.');
    if (ok) await reloadMine();
  }
  function edit(event) {
    setEditing(event.id); setForm({ title: event.title || '', capacity: String(event.capacity ?? 40) });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  function clearForm() { setEditing(''); setForm({ title: '', capacity: '40' }); }
  async function saveEvent(event) {
    event.preventDefault();
    if (!organizerId) return setError('Choose an organizer profile before publishing.');
    const body = { title: form.title.trim(), capacity: Number(form.capacity) };
    const ok = await perform('save', () => api(editing ? '/api/events/' + encodeURIComponent(editing) : '/api/events', {
      method: editing ? 'PATCH' : 'POST',
      body: JSON.stringify(editing ? body : { ...body, organizer_id: organizerId }),
    }), editing ? 'Event updated.' : 'Event published.');
    if (ok) clearForm();
  }
  async function toggleEvent(event) {
    const status = isOpen(event) ? 'closed' : 'open';
    await perform('status:' + event.id, () => api('/api/events/' + encodeURIComponent(event.id), {
      method: 'PATCH', body: JSON.stringify({ status }),
    }), status === 'open' ? 'Registrations reopened.' : 'Registrations closed.');
  }
  async function deleteEvent(event) {
    if (!window.confirm('Delete "' + event.title + '"? This cannot be undone.')) return;
    const ok = await perform('delete:' + event.id, () => api('/api/events/' + encodeURIComponent(event.id), { method: 'DELETE' }), 'Event deleted.');
    if (ok && editing === event.id) clearForm();
  }
  function downloadCsv() {
    if (!selectedEvent) return;
    const rows = [['Student email', 'User ID', 'RSVP time'], ...roster.map((row) => [row.users?.email || '', row.user_id || '', row.created_at || ''])];
    const csv = rows.map((row) => row.map((cell) => '"' + String(cell).replaceAll('"', '""') + '"').join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a'); anchor.href = url;
    anchor.download = (selectedEvent.title || 'event-roster').replace(/[^a-z0-9]+/gi, '-').toLowerCase() + '.csv';
    anchor.click(); URL.revokeObjectURL(url);
  }

  const profileOptions = role === 'student' ? students : organizers;
  const profileValue = role === 'student' ? studentId : organizerId;

  return <div className="app">
    <div className="progress"><span /></div>
    <header className="topbar">
      <a className="brand" href="#top"><span className="brand-icon"><Icon>hub</Icon></span>CampusConnect</a>
      <nav className="switch" aria-label="Choose workspace role">
        <button className={role === 'student' ? 'selected' : ''} aria-pressed={role === 'student'} onClick={() => setRole('student')}>Student</button>
        <button className={role === 'organizer' ? 'selected' : ''} aria-pressed={role === 'organizer'} onClick={() => setRole('organizer')}>Organizer</button>
      </nav>
      <label className="profile"><span>{role} profile</span><select value={profileValue} onChange={(event) => role === 'student' ? setStudentId(event.target.value) : setOrganizerId(event.target.value)} aria-label={role + ' profile'}>
        {profileOptions.map((user) => <option key={user.id} value={user.id}>{userLabel(user)}</option>)}
      </select></label>
    </header>

    <section id="top" className="hero"><div className="mesh" /><div className="hero-inner">
      <div><span className="eyebrow"><i /> LIVE CAMPUS DIRECTORY -- NO SIGN-IN</span><h1>Discover campus events and claim your seat.</h1><p>Browse what is happening, reserve a spot, or switch to Organizer to publish events and track registrations.</p></div>
      <div className="hero-actions"><div className="hero-count"><span className="mono">OPEN EVENTS</span><strong>{openEvents.length}</strong><small>accepting registrations</small></div><a className="button primary" href="#workspace">Explore events <Icon>arrow_downward</Icon></a></div>
    </div></section>

    <main id="workspace" className="workspace">
      {error && <div className="message error" role="alert"><Icon>error</Icon><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss">--</button></div>}
      {notice && <div className="message success" role="status"><Icon>check_circle</Icon>{notice}</div>}
      <div className="page-title"><div><span className="mono">{role === 'student' ? 'STUDENT DIRECTORY' : 'ORGANIZER OPERATIONS'}</span><h2>{role === 'student' ? 'Campus events' : 'Manage your events'}</h2></div><div className="sync"><i className={syncing ? 'working' : ''} />{syncing ? 'Refreshing' : 'Live refresh -- 12 seconds'}</div></div>

      {loading ? <div className="loading"><span className="spinner" />Loading live event data---</div> : role === 'student' ? <>
        <section className="metrics">
          <Metric icon="event_available" title="OPEN EVENTS" value={openEvents.length} note="Ready for registration" />
          <Metric icon="groups" title="TOTAL REGISTERED" value={events.reduce((sum, item) => sum + countOf(item), 0)} note="Across campus events" />
          <Metric icon="bookmark_added" title="YOUR RSVPS" value={registrations.length} note="Confirmed seats" />
          <Metric icon="chair" title="AVAILABLE SEATS" value={openEvents.reduce((sum, item) => sum + (Number.isFinite(seatsLeft(item)) ? seatsLeft(item) : 0), 0)} note="Across open events" />
        </section>
        <section className="section"><div className="section-head"><div><h3>Upcoming campus events</h3><p>Browse events and reserve or release your seat.</p></div><div className="filters">{[['all','All'],['open','Open'],['closed','Closed']].map(([key,text]) => <button key={key} className={filter === key ? 'active' : ''} aria-pressed={filter === key} onClick={() => setFilter(key)}>{text}</button>)}</div></div>
          {displayed.length ? <div className="event-grid">{displayed.map((event, index) => {
            const mine = registeredIds.has(event.id), available = seatsLeft(event), allowed = isOpen(event) && available > 0;
            return <article className="event-card" key={event.id} style={{ '--delay': index * 35 + 'ms' }}>
              <div className="event-meta"><span className={'badge ' + (isOpen(event) ? 'open' : 'closed')}>{isOpen(event) ? 'Open' : 'Closed'}</span><span className="mono">{countOf(event)} / {event.capacity ?? '---'} REGISTERED</span></div>
              <h4>{event.title}</h4><p className="owner"><Icon>person</Icon>{userLabel(organizers.find((user) => user.id === event.organizer_id))}</p>
              <div className="meter"><span style={{ width: Number.isFinite(Number(event.capacity)) && Number(event.capacity) > 0 ? Math.min(100, countOf(event) / Number(event.capacity) * 100) + '%' : '0%' }} /></div>
              <div className="card-foot"><span className="mono">{Number.isFinite(available) ? available + ' SEATS LEFT' : 'UNLIMITED'}</span><button className={'button ' + (mine ? 'soft' : 'primary')} disabled={busy === 'registration' || busy === 'cancel' || (!mine && !allowed)} onClick={() => mine ? deregister(event.id) : register(event)}><Icon>{mine ? 'check_circle' : allowed ? 'add' : 'block'}</Icon>{mine ? 'Cancel RSVP' : available <= 0 ? 'Full' : isOpen(event) ? 'RSVP seat' : 'Closed'}</button></div>
            </article>;
          })}</div> : <Empty title="No events found" text="Try another filter or check after the next refresh." />}
        </section>
        <section className="section registrations"><div className="section-head"><div><h3>Your registrations</h3><p>Cancel a registration to return its seat to the event.</p></div><span className="mono">{registrations.length} CONFIRMED</span></div>
          {registrations.length ? <div className="registration-list">{registrations.map((row) => {
            const event = row.events || events.find((item) => item.id === row.event_id) || {};
            return <article className="registration" key={row.id || row.event_id}><div className="ticket"><Icon>confirmation_number</Icon></div><div className="registration-copy"><strong>{event.title || 'Campus event'}</strong><span>Registered {timeLabel(row.created_at)}</span></div><button className="button outline danger" disabled={busy === 'cancel'} onClick={() => deregister(row.event_id)}>Cancel</button></article>;
          })}</div> : <div className="empty-inline">No registrations for this student profile yet.</div>}
        </section>
      </> : <>
        <section className="metrics three">
          <Metric icon="event_note" title="YOUR EVENTS" value={managed.length} note="Managed by this profile" />
          <Metric icon="groups" title="APPLICANTS" value={managed.reduce((sum, item) => sum + countOf(item), 0)} note="Current registrations" />
          <Metric icon="chair" title="OPEN CAPACITY" value={managed.filter(isOpen).reduce((sum, item) => sum + (Number.isFinite(seatsLeft(item)) ? seatsLeft(item) : 0), 0)} note="Seats remaining" />
        </section>
        <div className="organizer-grid">
          <section className="panel"><div className="panel-title"><div><span className="mono">{editing ? 'UPDATE LISTING' : 'NEW LISTING'}</span><h3>{editing ? 'Edit event' : 'Create event'}</h3></div><Icon>{editing ? 'edit_calendar' : 'add_circle'}</Icon></div>
            <form className="event-form" onSubmit={saveEvent}><label>Event title<input required maxLength="160" value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="e.g. Robotics Demo Night" /></label><label>Seat capacity<input required type="number" min="1" max="100000" value={form.capacity} onChange={(event) => setForm({ ...form, capacity: event.target.value })} /></label><p className="hint">Saved using the existing events table fields: title, capacity, status, and organizer.</p><div className="form-buttons"><button className="button primary" disabled={busy === 'save'}><Icon>publish</Icon>{busy === 'save' ? 'Saving---' : editing ? 'Save changes' : 'Publish event'}</button>{editing && <button type="button" className="button outline" onClick={clearForm}>Cancel</button>}</div></form>
          </section>
          <section className="panel"><div className="panel-title"><div><span className="mono">LIVE DIRECTORY</span><h3>Event participation</h3></div><span className="mono">{managed.length} EVENTS</span></div>
            {managed.length ? <div className="managed-list">{managed.map((event) => <article className="managed-event" key={event.id}><div className="managed-copy"><strong>{event.title}</strong><span className="mono">{countOf(event)} / {event.capacity ?? '---'} REGISTERED -- {Number.isFinite(seatsLeft(event)) ? seatsLeft(event) : '---'} LEFT</span></div><div className="actions"><button className="icon-button" title="Edit" aria-label={'Edit ' + event.title} onClick={() => edit(event)}><Icon>edit</Icon></button><button className="button outline compact" disabled={busy === 'status:' + event.id} onClick={() => toggleEvent(event)}>{isOpen(event) ? 'Close' : 'Reopen'}</button><button className="icon-button danger" title="Delete" aria-label={'Delete ' + event.title} onClick={() => deleteEvent(event)}><Icon>delete</Icon></button></div></article>)}</div> : <div className="empty-inline">No events belong to this organizer profile. Publish one to get started.</div>}
          </section>
        </div>
        <section className="panel roster"><div className="panel-title roster-title"><div><span className="mono">REGISTRATION ROSTER</span><h3>Registered students</h3></div><div className="roster-actions"><label><span className="mono">EVENT</span><select value={selectedEventId} onChange={(event) => setSelectedEventId(event.target.value)}>{managed.map((event) => <option key={event.id} value={event.id}>{event.title} -- {countOf(event)}</option>)}</select></label><button className="button outline" disabled={!selectedEvent || !roster.length} onClick={downloadCsv}><Icon>download</Icon>Export CSV</button></div></div>
          {selectedEvent ? <div className="table-wrap"><table><thead><tr><th>Student</th><th>User ID</th><th>RSVP time</th></tr></thead><tbody>{roster.map((row) => <tr key={row.id || row.user_id}><td>{row.users?.email || 'Student'}</td><td className="mono">{row.user_id}</td><td>{timeLabel(row.created_at)}</td></tr>)}</tbody></table>{!roster.length && <div className="empty-inline">No students have registered for this event.</div>}</div> : <div className="empty-inline">Choose an organizer profile with events to view its roster.</div>}
        </section>
      </>}
    </main>
    <footer className="footer"><span className="mono">CAMPUSCONNECT -- ACADEMIC YEAR 2026---2027</span><span>Open workspace -- Switch roles anytime</span></footer>
  </div>;
}
