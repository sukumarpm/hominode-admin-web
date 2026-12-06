import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Car, ParkingCircle, Plus, Search } from 'lucide-react';
import { Boundary, Modal, State } from './components';
import { useRows } from './data';
import { str, type Row, type Session } from './models';
import { useAuth } from './session';
import {
  assignedFlatId,
  availableVehicles,
  buildingLabel,
  filterParking,
  flatAllocationCount,
  flatLabel,
  isAssigned,
  parkingLimit,
  parkingSummary,
  slotCategory,
  vehicleNumber,
  type ParkingCategory,
} from './parking';
import { mutateParking, requireParkingAdmin } from './parkingService';
import { ParkingIllustration } from './ParkingIllustration';
import './parking.css';
import { ParkingBulkManage } from './ParkingBulkManage';

type Action = 'create' | 'edit' | 'assign' | 'view' | 'vehicle' | 'unassign' | 'delete';
type Editor = { action: Action; slot?: Row };
const message = (e: unknown) =>
  e instanceof Error ? e.message : 'Parking action failed. Please try again.';
export function ParkingManagement() {
  const { session } = useAuth();
  if (!session) return <Boundary message="Sign in to manage parking." />;
  try {
    requireParkingAdmin(session);
  } catch (e) {
    return <Boundary message={message(e)} />;
  }
  return <ParkingContent key={session.uid + ':' + session.community!.id} session={session} />;
}
function ParkingContent({ session }: { session: Session }) {
  const [revision, setRevision] = useState(0);
  const slots = useRows(session, 'parking', revision);
  const buildings = useRows(session, 'buildings', revision);
  const flats = useRows(session, 'units', revision);
  const vehicles = useRows(session, 'vehicles', revision);
  const residents = useRows(session, 'residents', revision);
  const [search, setSearch] = useState(''),
    [building, setBuilding] = useState('');
  const [category, setCategory] = useState(''),
    [status, setStatus] = useState('');
  const [editor, setEditor] = useState<Editor | null>(null),
    [notice, setNotice] = useState('');
  const summary = parkingSummary(slots.rows);
  const filtered = filterParking(slots.rows, buildings.rows, flats.rows, vehicles.rows, {
    search,
    building,
    category,
    status,
  });
  const companionError = [buildings, flats, vehicles, residents].find((r) => r.error)?.error;
  const companionLoading = [buildings, flats, vehicles, residents].some((r) => r.loading);
  const ready = !slots.loading && !slots.error && !companionError && !companionLoading;
  return (
    <div className="parking-page">
      <header className="page-header">
        <div>
          <p className="eyebrow">
            <ParkingCircle size={16} /> COMMUNITY PARKING
          </p>
          <h1>Parking Management</h1>
          <p>Create slots, assign them to flats, and manage associated vehicles.</p>
        </div>
        <div className="page-actions">
          <Link to="/resident-vehicles">
            <Car size={16} /> Vehicles
          </Link>
          <button
            className="primary"
            disabled={!ready}
            onClick={() => {
              setNotice('');
              setEditor({ action: 'create' });
            }}
          >
            <Plus size={16} /> Add Parking Slot
          </button>
          <ParkingBulkManage
            session={session}
            buildings={buildings.rows}
            flats={flats.rows}
            slots={slots.rows}
            disabled={!ready}
            onRefresh={() => setRevision((r) => r + 1)}
          />
        </div>
      </header>
      {notice && (
        <p role="status" className="parking-notice">
          {notice}
        </p>
      )}
      <section className="parking-summary" aria-label="Parking summary">
        {(
          [
            ['Total Slots', summary.total],
            ['Assigned', summary.assigned],
            ['Unassigned', summary.unassigned],
            ['Car Slots', summary.car],
            ['Two Wheeler', summary.twoWheeler],
          ] as const
        ).map(([label, count]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{slots.loading || slots.error ? '—' : count}</strong>
          </div>
        ))}
      </section>
      <div className="parking-tabs" role="group" aria-label="Assignment status">
        {(
          [
            ['', 'All Slots'],
            ['assigned', 'Assigned'],
            ['unassigned', 'Unassigned'],
          ] as const
        ).map(([value, label]) => (
          <button key={value} aria-pressed={status === value} onClick={() => setStatus(value)}>
            {label}
          </button>
        ))}
      </div>
      <section className="parking-filters" aria-label="Parking filters">
        <label>
          Building
          <select value={building} onChange={(e) => setBuilding(e.target.value)}>
            <option value="">All buildings</option>
            {buildings.rows.map((b) => (
              <option key={b.id} value={b.id}>
                {buildingLabel(b)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Parking category
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            <option>Car</option>
            <option>Two Wheeler</option>
          </select>
        </label>
        <label className="parking-search">
          <span>
            <Search size={14} /> Search parking
          </span>
          <input
            type="search"
            placeholder="Slot, building, flat or registration"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <button
          onClick={() => {
            setSearch('');
            setBuilding('');
            setCategory('');
            setStatus('');
          }}
        >
          Reset
        </button>
        <button
          onClick={() => {
            setEditor(null);
            setRevision((r) => r + 1);
          }}
        >
          Refresh
        </button>
      </section>
      {companionLoading && <p role="status">Loading parking options…</p>}
      {companionError && <p role="alert">Parking options could not be loaded: {companionError}</p>}
      <State
        resource={{ ...slots, rows: filtered }}
        empty={
          slots.rows.length
            ? 'No parking slots match your filters.'
            : 'No parking slots yet. Add a slot to get started.'
        }
      >
        <div className="parking-grid">
          {filtered.map((slot) => {
            const d = slot.data,
              assigned = isAssigned(d);
            const b = buildings.rows.find((r) => r.id === d.buildingId);
            const f = flats.rows.find((r) => r.id === assignedFlatId(d));
            const v = vehicles.rows.find((r) => r.id === d.vehicleId);
            const number = vehicleNumber(d) || (v ? vehicleNumber(v.data) : '');
            const open = (action: Action) => {
              setNotice('');
              setEditor({ action, slot });
            };
            return (
              <article
                className="parking-slot card"
                key={slot.id}
                aria-label={'Parking slot ' + str(d.slotNumber)}
              >
                <div className="parking-slot-heading">
                  <h2>{str(d.slotNumber) || slot.id}</h2>
                  <span className={'parking-status ' + (assigned ? 'assigned' : '')}>
                    {assigned ? 'Assigned' : 'Unassigned'}
                  </span>
                </div>
                <ParkingIllustration
                  category={slotCategory(d)}
                  hasVehicle={!!str(d.vehicleId) || !!number}
                />
                <p className="parking-category">{slotCategory(d) || 'Category unavailable'}</p>
                <dl>
                  <div>
                    <dt>Building</dt>
                    <dd>{b ? buildingLabel(b) : str(d.buildingId) || 'Unavailable'}</dd>
                  </div>
                  <div>
                    <dt>Flat / Unit</dt>
                    <dd>
                      {assigned
                        ? f
                          ? flatLabel(f)
                          : str(d.allocatedUnitLabel) || assignedFlatId(d) || 'Unavailable'
                        : 'Unassigned'}
                    </dd>
                  </div>
                  <div>
                    <dt>Vehicle</dt>
                    <dd>
                      {number ||
                        (str(d.vehicleId) ? 'Registration unavailable' : 'No associated vehicle')}
                    </dd>
                  </div>
                </dl>
                <div className="parking-slot-actions">
                  {assigned ? (
                    <>
                      <button disabled={!ready} onClick={() => open('view')}>
                        View allocation
                      </button>
                      <button disabled={!ready} onClick={() => open('vehicle')}>
                        {str(d.vehicleId) ? 'Change / remove vehicle' : 'Associate vehicle'}
                      </button>
                      <button disabled={!ready} onClick={() => open('unassign')}>
                        Unassign Parking
                      </button>
                    </>
                  ) : (
                    <button className="primary" disabled={!ready} onClick={() => open('assign')}>
                      Assign Parking
                    </button>
                  )}
                  <button disabled={!ready} onClick={() => open('edit')}>
                    Edit Slot
                  </button>
                  {!assigned && (
                    <button disabled={!ready} onClick={() => open('delete')}>
                      Delete Slot
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </State>
      {editor && (
        <ParkingEditor
          key={editor.action + (editor.slot?.id || '')}
          session={session}
          editor={editor}
          slots={slots.rows}
          buildings={buildings.rows}
          flats={flats.rows}
          vehicles={vehicles.rows}
          residents={residents.rows}
          onClose={() => setEditor(null)}
          onDone={() => {
            setEditor(null);
            setNotice('Parking updated successfully.');
            setRevision((r) => r + 1);
          }}
        />
      )}
    </div>
  );
}
const titles: Record<Action, string> = {
  create: 'Add Parking Slot',
  edit: 'Edit Parking Slot',
  assign: 'Assign Parking',
  view: 'Parking allocation',
  vehicle: 'Manage associated vehicle',
  unassign: 'Unassign Parking',
  delete: 'Delete Parking Slot',
};
function ParkingEditor({
  session,
  editor,
  slots,
  buildings,
  flats,
  vehicles,
  residents,
  onClose,
  onDone,
}: {
  session: Session;
  editor: Editor;
  slots: Row[];
  buildings: Row[];
  flats: Row[];
  vehicles: Row[];
  residents: Row[];
  onClose: () => void;
  onDone: () => void;
}) {
  const { action, slot } = editor,
    d = slot?.data || {};
  const [buildingId, setBuildingId] = useState(str(d.buildingId));
  const [slotNumber, setSlotNumber] = useState(str(d.slotNumber));
  const [category, setCategory] = useState<ParkingCategory>(slotCategory(d) || 'Car');
  const [notes, setNotes] = useState(str(d.notes));
  const [flatId, setFlatId] = useState(assignedFlatId(d));
  const [vehicleId, setVehicleId] = useState(str(d.vehicleId));
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const locked = useRef(false),
    controller = useRef<AbortController | null>(null);
  useEffect(() => {
    const c = new AbortController();
    controller.current = c;
    return () => c.abort();
  }, []);
  const flat = flats.find((f) => f.id === flatId);
  const allowedBuildings = buildings.filter((b) => !str(d.buildingId) || b.id === d.buildingId);
  const allowedFlats = flats.filter(
    (f) =>
      f.data.buildingId === buildingId &&
      f.data.isActive !== false &&
      !['deleted', 'removed', 'rejected'].includes(str(f.data.status).toLowerCase()),
  );
  const choices = slot ? availableVehicles(vehicles, flat, residents, slots, slot) : [];
  const metadata = action === 'create' || action === 'edit';
  const allocation = action === 'assign' || action === 'vehicle';
  const count = flatAllocationCount(slots, flatId),
    limit = parkingLimit(session.community!.data);
  const currentVehicleMissing = !!vehicleId && !choices.some((v) => v.id === vehicleId);
  async function submit() {
    if (locked.current || action === 'view') return;
    if (action === 'assign' && (!allowedFlats.some((f) => f.id === flatId) || count >= limit)) {
      setError('Choose an available flat below its parking limit.');
      return;
    }
    if (allocation && currentVehicleMissing) {
      setError('Select a compatible vehicle or choose no associated vehicle.');
      return;
    }
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      const signal = controller.current!.signal,
        slotId = slot?.id || '';
      if (action === 'create')
        await mutateParking(
          session,
          {
            name: 'createParkingSlot',
            payload: {
              buildingId,
              slotNumber: slotNumber.trim(),
              slotType: category,
              notes: notes.trim(),
            },
          },
          signal,
        );
      else if (action === 'edit')
        await mutateParking(
          session,
          {
            name: 'updateParkingSlotMetadata',
            payload: {
              slotId,
              slotNumber: slotNumber.trim(),
              slotType: category,
              notes: notes.trim(),
            },
          },
          signal,
        );
      else if (action === 'assign')
        await mutateParking(
          session,
          {
            name: 'allocateParkingSlot',
            payload: { slotId, flatId, vehicleId: vehicleId || null },
          },
          signal,
        );
      else if (action === 'vehicle')
        await mutateParking(
          session,
          {
            name: 'setParkingSlotVehicleAssociation',
            payload: { slotId, vehicleId: vehicleId || null },
          },
          signal,
        );
      else
        await mutateParking(
          session,
          {
            name: action === 'delete' ? 'deleteParkingSlot' : 'unallocateParkingSlot',
            payload: { slotId },
          },
          signal,
        );
      if (!signal.aborted) onDone();
    } catch (e) {
      if (!controller.current?.signal.aborted) setError(message(e));
    } finally {
      locked.current = false;
      if (!controller.current?.signal.aborted) setBusy(false);
    }
  }
  const b = buildings.find((r) => r.id === d.buildingId);
  return (
    <Modal title={titles[action]} onClose={onClose} dismissible={!busy} className="parking-dialog">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <fieldset disabled={busy}>
          {slot && (
            <div className="parking-allocation-preview">
              <ParkingIllustration
                category={slotCategory(d)}
                hasVehicle={!!str(d.vehicleId) || !!vehicleNumber(d)}
              />
              <div>
                <strong>
                  {str(d.slotNumber)} · {slotCategory(d) || 'Unknown category'}
                </strong>
                <p>Building: {b ? buildingLabel(b) : str(d.buildingId)}</p>
                <p>{isAssigned(d) ? 'Assigned' : 'Unassigned'}</p>
              </div>
            </div>
          )}
          {metadata && (
            <>
              {action === 'create' && (
                <label>
                  Building
                  <select
                    required
                    value={buildingId}
                    onChange={(e) => setBuildingId(e.target.value)}
                  >
                    <option value="">Select building</option>
                    {buildings.map((b) => (
                      <option key={b.id} value={b.id}>
                        {buildingLabel(b)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                Slot number
                <input
                  required
                  maxLength={40}
                  value={slotNumber}
                  onChange={(e) => setSlotNumber(e.target.value)}
                  pattern=".*\S.*"
                />
              </label>
              <label>
                Parking category
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ParkingCategory)}
                >
                  <option>Car</option>
                  <option>Two Wheeler</option>
                </select>
              </label>
              {isAssigned(d) && str(d.vehicleId) && (
                <p className="muted">
                  Changing category requires a compatible associated vehicle. Remove the association
                  first if needed.
                </p>
              )}
              <label>
                Notes
                <textarea
                  maxLength={500}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </label>
            </>
          )}
          {action === 'assign' && (
            <>
              <label>
                Building
                <select
                  required
                  value={buildingId}
                  onChange={(e) => {
                    setBuildingId(e.target.value);
                    setFlatId('');
                    setVehicleId('');
                  }}
                >
                  <option value="">Select building</option>
                  {allowedBuildings.map((b) => (
                    <option key={b.id} value={b.id}>
                      {buildingLabel(b)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Flat / Unit
                <select
                  required
                  value={flatId}
                  onChange={(e) => {
                    setFlatId(e.target.value);
                    setVehicleId('');
                  }}
                >
                  <option value="">Select flat / unit</option>
                  {allowedFlats.map((f) => (
                    <option key={f.id} value={f.id}>
                      {flatLabel(f)}
                    </option>
                  ))}
                </select>
              </label>
              {buildingId && !allowedFlats.length && <p>No available flats in this building.</p>}
              {flatId && (
                <p role="status">
                  Existing allocations: {count} / {limit} permitted slots
                </p>
              )}
            </>
          )}
          {allocation && (
            <>
              {action === 'vehicle' && (
                <p>Flat / Unit: {flat ? flatLabel(flat) : str(d.allocatedUnitLabel) || flatId}</p>
              )}
              <label>
                Associate vehicle (optional)
                <select
                  value={vehicleId}
                  onChange={(e) => setVehicleId(e.target.value)}
                  disabled={!flatId}
                >
                  <option value="">No associated vehicle</option>
                  {currentVehicleMissing && (
                    <option value={vehicleId} disabled>
                      Current vehicle unavailable — choose another or remove
                    </option>
                  )}
                  {choices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {vehicleNumber(v.data) || v.id}
                    </option>
                  ))}
                </select>
              </label>
              <p className="muted">The slot is assigned to the flat. A vehicle is optional.</p>
            </>
          )}
          {action === 'view' && (
            <dl className="parking-details">
              <div>
                <dt>Flat / Unit</dt>
                <dd>
                  {flat ? flatLabel(flat) : str(d.allocatedUnitLabel) || flatId || 'Unavailable'}
                </dd>
              </div>
              <div>
                <dt>Vehicle</dt>
                <dd>
                  {vehicleNumber(d) ||
                    vehicleNumber(vehicles.find((v) => v.id === d.vehicleId)?.data || {}) ||
                    'No associated vehicle'}
                </dd>
              </div>
              <div>
                <dt>Notes</dt>
                <dd>{str(d.notes) || '—'}</dd>
              </div>
            </dl>
          )}
          {action === 'unassign' && (
            <p>
              Unassign this slot from {flat ? flatLabel(flat) : str(d.allocatedUnitLabel) || flatId}
              ? This also removes its vehicle association.
            </p>
          )}
          {action === 'delete' && (
            <p>Delete slot {str(d.slotNumber)}? Only unassigned slots can be deleted.</p>
          )}
        </fieldset>
        {error && (
          <p role="alert" className="parking-error">
            {error}
          </p>
        )}
        <div className="parking-dialog-actions">
          <button type="button" disabled={busy} onClick={onClose}>
            {action === 'view' ? 'Close' : 'Cancel'}
          </button>
          {action !== 'view' && (
            <button
              className="primary"
              disabled={busy || (action === 'assign' && (!flatId || count >= limit))}
              type="submit"
            >
              {busy
                ? 'Saving…'
                : action === 'create'
                  ? 'Create Slot'
                  : action === 'assign'
                    ? 'Assign Slot'
                    : action === 'delete'
                      ? 'Delete Slot'
                      : action === 'unassign'
                        ? 'Unassign Slot'
                        : 'Save changes'}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
