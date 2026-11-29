import { useEffect, useRef, useState, type FormEvent } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { call, firebase } from './firebase';
import { currentAuthority } from './actions';
import { Card, Modal, Pill, State } from './components';
import { useRows } from './data';
import { dateLabel, first, str, type Data, type Row, type Session } from './models';

type Directory = {
  operationsEnabled?: boolean;
  role: string;
  communityId: string;
  residents: { id: string; name: string; unit: string }[];
};
type OperationModule = 'vehicles' | 'parcels';
type Action = 'create' | 'edit' | 'deactivate' | 'collect' | 'cancel';
const valueOf = (data: Data, key: string) => str(data[key]);

export function CommunityOperationsPage({
  session,
  module,
}: {
  session: Session;
  module: OperationModule;
}) {
  const vehicle = module === 'vehicles';
  const resource = useRows(session, vehicle ? 'vehicles' : 'deliveries');
  const [directory, setDirectory] = useState<Directory | null>(null);
  const [directoryError, setDirectoryError] = useState('');
  const [selection, setSelection] = useState<{ action: Action; row?: Row } | null>(null);
  const [history, setHistory] = useState<Row | null>(null);
  const [search, setSearch] = useState('');
  const [success, setSuccess] = useState('');
  const communityId = session.community?.id;
  useEffect(() => {
    let active = true;
    void currentAuthority(session)
      .then(() => call<Directory>('getCommunityOperationsContext', { communityId }))
      .then((result) => {
        if (active) setDirectory(result);
      })
      .catch(() => {
        if (active) setDirectoryError('Management access could not be loaded. Refresh to retry.');
      });
    return () => {
      active = false;
    };
  }, [session, communityId]);
  const canManage =
    directory?.operationsEnabled === true &&
    (vehicle
      ? ['admin', 'resident'].includes(directory.role)
      : ['admin', 'security'].includes(directory.role));
  const rows = resource.rows.filter((row) =>
    Object.values(row.data).some(
      (value) => typeof value === 'string' && value.toLowerCase().includes(search.toLowerCase()),
    ),
  );
  return (
    <section className="community-operations">
      <header className="page-header">
        <div>
          <p className="eyebrow">{session.community?.data.name as string}</p>
          <h1>{vehicle ? 'Resident vehicles' : 'Parcel deliveries'}</h1>
          <p>
            {vehicle
              ? 'Resident registrations and parking references.'
              : 'Incoming parcels, collection records and corrections.'}
          </p>
        </div>
        {canManage && (
          <button
            className="primary"
            onClick={() => {
              setSuccess('');
              setSelection({ action: 'create' });
            }}
          >
            {vehicle ? 'Add vehicle' : 'Log incoming parcel'}
          </button>
        )}
      </header>
      {directoryError && <p role="alert">{directoryError}</p>}
      {success && <p role="status">{success}</p>}
      {directory && directory.operationsEnabled !== true && (
        <p role="status">
          Managed vehicle and parcel actions are not activated. Existing records remain available to
          authorized users.
        </p>
      )}
      <label>
        Search {vehicle ? 'vehicles' : 'parcels'}
        <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
      </label>
      <Card>
        <State
          resource={resource}
          empty={vehicle ? 'No registered vehicles.' : 'No parcel records.'}
        >
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>{vehicle ? 'Vehicle' : 'Courier / tracking'}</th>
                  <th>Resident / unit</th>
                  <th>Status</th>
                  <th>{vehicle ? 'Updated' : 'Received / collected'}</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const data = row.data,
                    editable = vehicle
                      ? data.status !== 'inactive'
                      : ['pending', 'overdue'].includes(str(data.status));
                  return (
                    <tr key={row.id}>
                      <td>
                        {vehicle
                          ? first(data, ['plateNumber', 'vehicleNumber'])
                          : str(data.courier)}
                        <small>
                          {vehicle
                            ? first(data, ['type', 'vehicleType', 'name'])
                            : str(data.trackingId)}
                        </small>
                      </td>
                      <td>
                        {str(data.residentName) || str(data.residentId || data.userId)}
                        <small>
                          {first(data, ['flatLabel', 'unit', 'flatId']) || 'Unit not recorded'}
                        </small>
                      </td>
                      <td>
                        <Pill value={str(data.status) || 'Registered'} />
                      </td>
                      <td>
                        {dateLabel(data.receivedAt || data.updatedAt)}
                        {data.collectedAt ? (
                          <small>
                            Collected {dateLabel(data.collectedAt)} by {str(data.collectedBy)}
                          </small>
                        ) : null}
                      </td>
                      <td>
                        <div className="operation-actions">
                          {canManage && editable && (
                            <>
                              <button onClick={() => setSelection({ action: 'edit', row })}>
                                Edit
                              </button>
                              {!vehicle && (
                                <button onClick={() => setSelection({ action: 'collect', row })}>
                                  Mark collected
                                </button>
                              )}
                              <button
                                onClick={() =>
                                  setSelection({ action: vehicle ? 'deactivate' : 'cancel', row })
                                }
                              >
                                {vehicle ? 'Deactivate' : 'Cancel entry'}
                              </button>
                            </>
                          )}
                          {directory?.operationsEnabled === true && directory?.role === 'admin' && (
                            <button onClick={() => setHistory(row)}>History</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!rows.length && <p>No matching records.</p>}
        </State>
      </Card>
      {selection && directory && (
        <OperationForm
          key={`${selection.action}:${selection.row?.id || 'new'}`}
          session={session}
          module={module}
          directory={directory}
          {...selection}
          onClose={() => setSelection(null)}
          onSaved={() => {
            setSelection(null);
            setSuccess('Saved. The live list will update.');
          }}
        />
      )}
      {history && (
        <OperationHistory
          session={session}
          module={module}
          row={history}
          onClose={() => setHistory(null)}
        />
      )}
    </section>
  );
}

export function OperationForm({
  session,
  module,
  directory,
  action,
  row,
  onClose,
  onSaved,
}: {
  session: Session;
  module: OperationModule;
  directory: Directory;
  action: Action;
  row?: Row;
  onClose: () => void;
  onSaved: () => void;
}) {
  const data = row?.data || {},
    vehicle = module === 'vehicles',
    editing = action === 'create' || action === 'edit';
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const locked = useRef(false),
    requestId = useRef(crypto.randomUUID());
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    const form = new FormData(event.currentTarget),
      fields: Data = {};
    for (const [key, value] of form) fields[key] = String(value).trim();
    try {
      await currentAuthority(session);
      await call('manageCommunityOperation', {
        communityId: session.community?.id,
        module,
        action,
        requestId: requestId.current,
        ...(row ? { recordId: row.id, expectedVersion: row.data.version ?? 0 } : {}),
        fields,
      });
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save. Refresh and retry.');
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  const title =
    action === 'create'
      ? vehicle
        ? 'Add resident vehicle'
        : 'Log incoming parcel'
      : action === 'edit'
        ? 'Correct details'
        : action === 'collect'
          ? 'Record parcel collection'
          : vehicle
            ? 'Deactivate vehicle'
            : 'Cancel parcel entry';
  const input = (
    key: string,
    label: string,
    required = false,
    maxLength = 120,
    defaultValue = valueOf(data, key),
  ) => (
    <label key={key}>
      {label}
      <input
        name={key}
        required={required}
        maxLength={maxLength}
        defaultValue={defaultValue}
        disabled={busy}
      />
    </label>
  );
  return (
    <Modal title={title} onClose={onClose} dismissible={!busy}>
      <form className="operation-form" onSubmit={(event) => void submit(event)}>
        {editing && (
          <>
            {action === 'create' ? (
              <label>
                Resident / unit
                <select
                  name="residentId"
                  required
                  disabled={busy}
                  defaultValue={directory.role === 'resident' ? session.uid : ''}
                >
                  <option value="">Select resident</option>
                  {directory.residents.map((resident) => (
                    <option key={resident.id} value={resident.id}>
                      {resident.name || resident.id} · {resident.unit}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p>
                Resident: {str(data.residentName) || str(data.residentId || data.userId)} ·{' '}
                {first(data, ['flatLabel', 'flatId', 'unit'])}
              </p>
            )}
            {vehicle ? (
              <>
                {input('name', 'Vehicle name', false, 100)}
                {input(
                  'plateNumber',
                  'Registration number',
                  true,
                  40,
                  first(data, ['plateNumber', 'vehicleNumber']),
                )}
                {input('type', 'Vehicle type', true, 40, first(data, ['type', 'vehicleType']))}
                {input('color', 'Color', false, 60)}
              </>
            ) : (
              <>
                {input('courier', 'Courier', true, 100)}
                {input('trackingId', 'Tracking reference')}
                <label>
                  Notes
                  <textarea
                    name="notes"
                    maxLength={1000}
                    defaultValue={str(data.notes)}
                    disabled={busy}
                  />
                </label>
              </>
            )}
          </>
        )}
        {action === 'collect' && (
          <>
            {input('collectedBy', 'Collected by (name / relationship)', true)}
            <p>The collection time and your staff identity are recorded automatically.</p>
          </>
        )}
        {(action === 'deactivate' || action === 'cancel') && (
          <>
            <p>
              {vehicle
                ? 'Release any parking assignment first. The vehicle and its history are retained.'
                : 'The entry and its history are retained. Collected parcels cannot be cancelled.'}
            </p>
            <label>
              Reason
              <textarea name="reason" required maxLength={500} disabled={busy} />
            </label>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="operation-actions">
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
          <button type="button" disabled={busy} onClick={onClose}>
            Close
          </button>
        </div>
      </form>
    </Modal>
  );
}

function OperationHistory({
  session,
  module,
  row,
  onClose,
}: {
  session: Session;
  module: OperationModule;
  row: Row;
  onClose: () => void;
}) {
  const [events, setEvents] = useState<Row[]>([]),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true);
  useEffect(
    () =>
      onSnapshot(
        query(
          collection(firebase().db, `${module}/${row.id}/history`),
          where('communityId', '==', session.community?.id),
        ),
        (snapshot) => {
          setEvents(snapshot.docs.map((doc) => ({ id: doc.id, data: doc.data() })));
          setLoading(false);
        },
        () => {
          setError('History could not be loaded.');
          setLoading(false);
        },
      ),
    [session, module, row.id],
  );
  return (
    <Modal title="Record history" onClose={onClose}>
      <p>
        Record ID: <code>{row.id}</code>
      </p>
      {loading && <p role="status">Loading history…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && !events.length && (
        <p>No audited events are available for this historical record.</p>
      )}
      {events
        .sort(
          (a, b) =>
            Number((a.data.after as Data)?.version) - Number((b.data.after as Data)?.version),
        )
        .map((event) => (
          <details key={event.id}>
            <summary>
              {str(event.data.action)} · {dateLabel(event.data.occurredAt)} ·{' '}
              {str(event.data.actorRole)} / {str(event.data.actorUid)}
            </summary>
            <pre>
              {JSON.stringify({ before: event.data.before, after: event.data.after }, null, 2)}
            </pre>
          </details>
        ))}
    </Modal>
  );
}
