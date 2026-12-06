import { useEffect, useRef, useState } from 'react';
import { Modal } from './components';
import { str, type Row, type Session } from './models';
import {
  buildingLabel,
  flatLabel,
  parkingLimit,
  slotCategory,
  isAssigned,
  assignedFlatId,
  type ParkingCategory,
} from './parking';
import {
  downloadCsv,
  previewAllocation,
  previewImport,
  reportCsv,
  sequential,
  template,
  type BulkData,
  type PlanRow,
} from './parkingBulk';
import { executeBulk, loadBulkData, type BulkResult } from './parkingBulkService';
import { parseParkingFile } from './parkingSpreadsheet';
import './parkingBulk.css';
type Mode = 'create' | 'upload' | 'allocate';
const titles: Record<Mode, string> = {
  create: 'Bulk Create Parking Slots',
  upload: 'Upload Excel / CSV',
  allocate: 'Allocate Parking by Flat',
};
export function ParkingBulkManage({
  session,
  buildings,
  flats,
  slots,
  onRefresh,
  disabled,
}: {
  session: Session;
  buildings: Row[];
  flats: Row[];
  slots: Row[];
  onRefresh: () => void;
  disabled: boolean;
}) {
  const [mode, setMode] = useState<Mode | null>(null);
  return (
    <>
      <details className="parking-bulk-menu">
        <summary aria-disabled={disabled}>Bulk Manage ▾</summary>
        <div>
          {(['upload', 'create', 'allocate'] as Mode[]).map((m) => (
            <button
              key={m}
              disabled={disabled}
              onClick={() => {
                setMode(m);
                document
                  .querySelector<HTMLDetailsElement>('.parking-bulk-menu')
                  ?.removeAttribute('open');
              }}
            >
              {titles[m]}
            </button>
          ))}
        </div>
      </details>
      {mode && (
        <BulkDialog
          key={mode}
          mode={mode}
          session={session}
          initial={{ buildings, flats, slots, limit: parkingLimit(session.community!.data) }}
          close={() => setMode(null)}
          refresh={onRefresh}
        />
      )}
    </>
  );
}
function BulkDialog({
  mode,
  session,
  initial,
  close,
  refresh,
}: {
  mode: Mode;
  session: Session;
  initial: BulkData;
  close: () => void;
  refresh: () => void;
}) {
  const [data, setData] = useState(initial),
    [building, setBuilding] = useState(''),
    [category, setCategory] = useState<ParkingCategory>('Car');
  const [prefix, setPrefix] = useState('C-'),
    [start, setStart] = useState(1),
    [quantity, setQuantity] = useState(50),
    [padding, setPadding] = useState(3),
    [target, setTarget] = useState(1);
  const [manual, setManual] = useState(false),
    [selected, setSelected] = useState<string[]>([]),
    [file, setFile] = useState<File | null>(null);
  const [plan, setPlan] = useState<PlanRow[] | null>(null),
    [results, setResults] = useState<BulkResult[] | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [confirmed, setConfirmed] = useState(false);
  const lock = useRef(false),
    controller = useRef<AbortController | null>(null);
  useEffect(() => {
    controller.current = new AbortController();
    return () => controller.current?.abort();
  }, []);
  const counts = {
    valid: plan?.filter((r) => r.status === 'valid').length || 0,
    skipped: plan?.filter((r) => r.status === 'skipped').length || 0,
    invalid: plan?.filter((r) => r.status === 'invalid').length || 0,
  };
  const eligible = data.flats.filter(
    (f) =>
      (!building || f.data.buildingId === building) &&
      f.data.isActive !== false &&
      !['deleted', 'removed', 'rejected'].includes(str(f.data.status).toLowerCase()),
  );
  const available = data.slots.filter(
    (s) =>
      (!building || s.data.buildingId === building) &&
      slotCategory(s.data) === category &&
      !isAssigned(s.data) &&
      !assignedFlatId(s.data) &&
      !str(s.data.vehicleId),
  ).length;
  async function preview() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const current = await loadBulkData(session);
      if (controller.current?.signal.aborted) return;
      setData(current);
      let next: PlanRow[];
      if (mode === 'create')
        next = previewImport(
          sequential(prefix, start, quantity, padding).map((number, i) => ({
            row: i + 1,
            building,
            flat: '',
            number,
            category,
          })),
          current,
          true,
        );
      else if (mode === 'allocate')
        next = previewAllocation(current, building, category, target, manual ? selected : null);
      else {
        if (!file) throw Error('Choose an XLSX or CSV file.');
        next = previewImport(await parseParkingFile(file), current);
      }
      if (controller.current?.signal.aborted) return;
      if (!next.length) throw Error('No records to preview.');
      setPlan(next);
      setConfirmed(false);
      setResults(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Preview failed.');
    } finally {
      lock.current = false;
      if (!controller.current?.signal.aborted) setBusy(false);
    }
  }
  async function execute(retry = false) {
    if (lock.current || !plan || !confirmed) return;
    lock.current = true;
    setBusy(true);
    setError('');
    const rows = retry ? results!.filter((r) => r.status === 'failed').map((r) => r.record) : plan;
    const previous = retry ? results!.filter((r) => r.status !== 'failed') : [];
    try {
      await executeBulk(
        session,
        rows,
        (r) => {
          if (!controller.current?.signal.aborted)
            setResults([
              ...previous,
              ...r.map((item) => ({
                ...item,
                created:
                  item.created ||
                  !!results?.find((old) => old.record.row === item.record.row)?.created,
              })),
            ]);
        },
        controller.current!.signal,
        mode === 'allocate',
      );
    } catch (e) {
      if (!controller.current?.signal.aborted)
        setError(e instanceof Error ? e.message : 'Execution failed.');
    } finally {
      lock.current = false;
      if (!controller.current?.signal.aborted) {
        setBusy(false);
        refresh();
      }
    }
  }
  const rows = results
    ? results.map((r) => ({
        ...r.record,
        status: r.status,
        reason: r.reason + (r.slotId ? ` Slot ID: ${r.slotId}` : ''),
      }))
    : plan;
  return (
    <Modal title={titles[mode]} onClose={close} dismissible={!busy} className="parking-bulk-dialog">
      <p className="parking-bulk-steps">1 Configure → 2 Preview & confirm → 3 Results</p>
      {!plan ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void preview();
          }}
        >
          <fieldset disabled={busy}>
            {mode !== 'upload' && (
              <div className="parking-bulk-fields">
                <label>
                  Building
                  <select
                    required={mode === 'create'}
                    value={building}
                    onChange={(e) => {
                      setBuilding(e.target.value);
                      setSelected([]);
                    }}
                  >
                    <option value="">
                      {mode === 'create' ? 'Select building' : 'All authorized buildings'}
                    </option>
                    {data.buildings.map((b) => (
                      <option key={b.id} value={b.id}>
                        {buildingLabel(b)}
                      </option>
                    ))}
                  </select>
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
              </div>
            )}
            {mode === 'create' && (
              <>
                <div className="parking-bulk-fields">
                  <label>
                    Prefix
                    <input
                      value={prefix}
                      maxLength={30}
                      onChange={(e) => setPrefix(e.target.value)}
                    />
                  </label>
                  <label>
                    Starting number
                    <input
                      type="number"
                      min={0}
                      required
                      value={start}
                      onChange={(e) => setStart(Number(e.target.value))}
                    />
                  </label>
                  <label>
                    Number of slots
                    <input
                      type="number"
                      min={1}
                      max={500}
                      required
                      value={quantity}
                      onChange={(e) => setQuantity(Number(e.target.value))}
                    />
                  </label>
                  <label>
                    Number padding
                    <input
                      type="number"
                      min={1}
                      max={10}
                      required
                      value={padding}
                      onChange={(e) => setPadding(Number(e.target.value))}
                    />
                  </label>
                </div>
                <p>Creates up to 500 unassigned slots per run. Existing slots will be skipped.</p>
              </>
            )}
            {mode === 'upload' && (
              <>
                <p>
                  Import the first worksheet of an XLSX file or a CSV file (up to 5 MB / 500 rows).
                </p>
                <label>
                  Parking file
                  <input
                    required
                    type="file"
                    accept=".xlsx,.csv"
                    onChange={(e) => setFile(e.target.files?.[0] || null)}
                  />
                </label>
                <button type="button" onClick={() => downloadCsv('parking-template.csv', template)}>
                  Download CSV template for Excel
                </button>
                <details>
                  <summary>View guidelines</summary>
                  <p>
                    Columns: Building, Flat / Unit, Slot Number, Slot Type. Flat / Unit is optional.
                    Use canonical IDs or unique names; ambiguous matches are rejected. Car and Two
                    Wheeler are supported; Bike/Scooter normalize to Two Wheeler. Existing
                    assignments are preserved. No vehicle or resident names are needed. Format
                    numeric slot identifiers as text to retain leading zeros.
                  </p>
                </details>
              </>
            )}
            {mode === 'allocate' && (
              <>
                <label>
                  Target total slots per flat
                  <input
                    type="number"
                    min={1}
                    max={data.limit}
                    required
                    value={target}
                    onChange={(e) => setTarget(Number(e.target.value))}
                  />
                </label>
                <label>
                  Select flats
                  <select
                    value={manual ? 'manual' : 'all'}
                    onChange={(e) => setManual(e.target.value === 'manual')}
                  >
                    <option value="all">All eligible flats</option>
                    <option value="manual">Choose flats</option>
                  </select>
                </label>
                {manual && (
                  <div className="parking-bulk-flats">
                    {eligible.map((f) => (
                      <label key={f.id}>
                        <input
                          type="checkbox"
                          checked={selected.includes(f.id)}
                          onChange={(e) =>
                            setSelected((v) =>
                              e.target.checked ? [...v, f.id] : v.filter((id) => id !== f.id),
                            )
                          }
                        />
                        {buildingLabel(
                          data.buildings.find((b) => b.id === f.data.buildingId) || {
                            id: str(f.data.buildingId),
                            data: {},
                          },
                        )}{' '}
                        · {flatLabel(f)}
                      </label>
                    ))}
                  </div>
                )}
                <p>
                  {manual ? selected.length : eligible.length} selected flats · {available}{' '}
                  available compatible slots · Community limit: {data.limit}
                </p>
                <p>
                  Only additional slots needed to reach the target will be proposed. Existing
                  assignments remain unchanged.
                </p>
              </>
            )}
          </fieldset>
          <div className="parking-bulk-actions">
            <button type="button" disabled={busy} onClick={close}>
              Cancel
            </button>
            <button className="primary" disabled={busy} type="submit">
              {busy ? 'Preparing…' : 'Preview'}
            </button>
          </div>
        </form>
      ) : (
        <>
          <p role="status">
            {counts.valid} valid · {counts.skipped} skipped · {counts.invalid} invalid
          </p>
          {mode === 'allocate' && (
            <p>
              Selected flats: {new Set(plan.map((r) => r.flatId)).size} · Already at target:{' '}
              {new Set(plan.filter((r) => r.status === 'skipped').map((r) => r.flatId)).size} ·
              Requiring allocation:{' '}
              {new Set(plan.filter((r) => r.status === 'valid').map((r) => r.flatId)).size} ·
              Capacity shortfall:{' '}
              {new Set(plan.filter((r) => r.status === 'invalid').map((r) => r.flatId)).size} ·
              Available compatible slots: {available}
            </p>
          )}
          <div className="parking-bulk-table">
            <table>
              <thead>
                <tr>
                  {['Row', 'Building', 'Flat / Unit', 'Slot', 'Category', 'Status', 'Reason'].map(
                    (s) => (
                      <th key={s}>{s}</th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {rows?.map((r, i) => (
                  <tr key={i}>
                    <td>{r.row}</td>
                    <td>{r.building}</td>
                    <td>{r.flat || '—'}</td>
                    <td>{r.number || '—'}</td>
                    <td>{r.category}</td>
                    <td>{r.status}</td>
                    <td>{r.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {results && (
            <p role="status">
              Processed {results.length} / {plan.length} · Created:{' '}
              {results.filter((r) => r.created).length} · Allocated:{' '}
              {results.filter((r) => r.allocated).length} · Skipped:{' '}
              {results.filter((r) => r.status === 'skipped').length} · Failed:{' '}
              {results.filter((r) => r.status === 'failed').length}
            </p>
          )}
          {!results && (
            <label className="parking-bulk-confirm">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                disabled={busy}
              />
              I confirm execution of {counts.valid} valid records. {counts.skipped + counts.invalid}{' '}
              skipped or invalid records will not run.
            </label>
          )}
          <div className="parking-bulk-actions">
            <button disabled={busy} onClick={close}>
              Close
            </button>
            {!results && (
              <button
                disabled={busy}
                onClick={() => {
                  setPlan(null);
                  setConfirmed(false);
                }}
              >
                Back
              </button>
            )}
            {!results && (
              <button
                className="primary"
                disabled={busy || !confirmed || !counts.valid}
                onClick={() => void execute()}
              >
                Execute valid records
              </button>
            )}
            {results && (
              <>
                <button
                  disabled={busy}
                  onClick={() =>
                    downloadCsv(
                      'parking-results.csv',
                      reportCsv([
                        [
                          'Row',
                          'Building',
                          'Flat / Unit',
                          'Slot Number',
                          'Slot Type',
                          'Status',
                          'Created',
                          'Allocated',
                          'Slot ID',
                          'Reason',
                        ],
                        ...results.map((r) => [
                          r.record.row,
                          r.record.building,
                          r.record.flat,
                          r.record.number,
                          r.record.category,
                          r.status,
                          String(r.created),
                          String(r.allocated),
                          r.slotId || '',
                          r.reason,
                        ]),
                      ]),
                    )
                  }
                >
                  Download result CSV
                </button>
                {results.some((r) => r.status === 'failed') && (
                  <button disabled={busy} onClick={() => void execute(true)}>
                    Retry failed records
                  </button>
                )}
              </>
            )}
          </div>
          {busy && <p role="status">Processing sequentially. Keep this dialog open.</p>}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </Modal>
  );
}
