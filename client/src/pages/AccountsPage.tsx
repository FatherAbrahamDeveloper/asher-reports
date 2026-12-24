import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, Field, Input, Select, Spinner } from '../components/ui';
import { api, apiImage, ApiError } from '../lib/api';
import { ROLE_LABEL, useAuth, type Business, type Role } from '../lib/auth';
import { dateTime } from '../lib/format';

type Status = 'PENDING' | 'ACTIVE' | 'REJECTED' | 'DEACTIVATED';
type U = {
  id: string; fullName: string; username: string | null; email: string | null; phone: string | null;
  role: Role | null; status: Status; statusReason: string | null; requestedBusiness: Business | null; business: Business | null;
  photoFaceChecked: boolean; hasPhoto: boolean; createdAt: string; lastLoginAt: string | null;
};

const TABS: { key: Status; label: string }[] = [
  { key: 'PENDING', label: 'Waiting for approval' }, { key: 'ACTIVE', label: 'Active' },
  { key: 'DEACTIVATED', label: 'Deactivated' }, { key: 'REJECTED', label: 'Rejected' },
];
const BUSINESS_NAME: Record<Business, string> = { STORE: 'Asher Superstores', HOTEL: 'Asher Hotel and Suites', RENAMY: 'Renamy (core staff)' };
const staffRoleFor = (b: Business | null): Role => (b === 'HOTEL' ? 'HOTEL_STAFF' : b === 'RENAMY' ? 'RENAMY_STAFF' : 'STORE_STAFF');
const businessForRole = (r: Role): Business | null => (r === 'STORE_STAFF' ? 'STORE' : r === 'HOTEL_STAFF' ? 'HOTEL' : r === 'RENAMY_STAFF' ? 'RENAMY' : null);

export function AccountsPage() {
  const { can } = useAuth();
  const [tab, setTab] = useState<Status>('PENDING');
  const { data, isLoading } = useQuery({ queryKey: ['users'], queryFn: () => api<U[]>('/users') });
  const list = (data ?? []).filter((u) => u.status === tab);
  const pendingCount = (data ?? []).filter((u) => u.status === 'PENDING').length;

  return (
    <div className="space-y-4">
      <h1 className="text-[1.75rem] font-semibold leading-tight sm:text-3xl">Staff accounts</h1>
      {!can('users.manage') && <Alert tone="info">You can view accounts. Only the Super Admin can approve or change them.</Alert>}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-sm font-medium ${tab === t.key ? 'bg-brand text-on-brand' : 'bg-surface text-ink/70 border border-ink/10'}`}>
            {t.label}{t.key === 'PENDING' && pendingCount ? ` (${pendingCount})` : ''}
          </button>
        ))}
      </div>
      {isLoading ? <Spinner /> : list.length === 0 ? (
        <Card><p className="text-ink/60">No accounts here.</p></Card>
      ) : (
        <div className="space-y-3">{list.map((u) => <UserCard key={u.id} u={u} canManage={can('users.manage')} />)}</div>
      )}
    </div>
  );
}

function Photo({ u }: { u: U }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!u.hasPhoto) return;
    let url: string | null = null;
    apiImage(`/users/${u.id}/photo`).then((p) => { url = p; setSrc(p); }).catch(() => undefined);
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [u.id, u.hasPhoto]);
  return (
    <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-full bg-ink/5 text-xl font-semibold text-ink/40">
      {src ? <img src={src} alt={`Photo of ${u.fullName}`} className="size-full object-cover" /> : u.fullName[0]}
    </div>
  );
}

function UserCard({ u, canManage }: { u: U; canManage: boolean }) {
  const qc = useQueryClient();
  const { me } = useAuth();
  const isSelf = me?.user.id === u.id;
  const [mode, setMode] = useState<null | 'approve' | 'reject' | 'role' | 'deactivate'>(null);
  const [role, setRole] = useState<Role>(u.role ?? staffRoleFor(u.requestedBusiness));
  const [reason, setReason] = useState('');
  const [tempPw, setTempPw] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) => api<{ temporaryPassword?: string }>(`/users/${u.id}/${path}`, { method: path === 'role' ? 'PATCH' : 'POST', json: body ?? {} }),
    onSuccess: (res) => { setMode(null); setError(null); if (res?.temporaryPassword) setTempPw(res.temporaryPassword); void qc.invalidateQueries({ queryKey: ['users'] }); },
    onError: (e: ApiError) => setError(e.message),
  });

  const business = u.business ?? (u.status === 'PENDING' ? u.requestedBusiness : null);
  return (
    <Card className="space-y-3">
      <div className="flex gap-3">
        <Photo u={u} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{u.fullName}</span>
            {u.role && <Badge tone={u.role === 'STORE_STAFF' ? 'store' : u.role === 'HOTEL_STAFF' ? 'hotel' : 'renamy'}>{ROLE_LABEL[u.role]}</Badge>}
          </div>
          <div className="truncate text-sm text-ink/65">{[u.phone, u.username, u.email].filter(Boolean).join(' · ')}</div>
          <div className="text-xs text-ink/55">
            {u.status === 'PENDING' && business && <>Asked to join <b>{BUSINESS_NAME[business]}</b> · </>}
            {u.status === 'PENDING' ? `Signed up ${dateTime(u.createdAt)}` : `Last sign-in ${dateTime(u.lastLoginAt)}`}
            {u.hasPhoto && !u.photoFaceChecked && ' · photo not auto-checked'}
          </div>
          {u.statusReason && <div className="text-xs text-ink/55">Reason: {u.statusReason}</div>}
        </div>
      </div>

      {tempPw && (
        <Alert tone="success">Temporary password: <b className="font-mono select-all">{tempPw}</b>. Give it to {u.fullName.split(' ')[0]} privately; they'll be asked to change it.</Alert>
      )}
      {error && <Alert>{error}</Alert>}

      {canManage && mode === null && (
        <div className="flex flex-wrap gap-2">
          {u.status === 'PENDING' && <>
            <Button onClick={() => setMode('approve')}>Approve</Button>
            <Button variant="secondary" onClick={() => setMode('reject')}>Reject</Button>
          </>}
          {u.status === 'ACTIVE' && <>
            <Button variant="secondary" onClick={() => setMode('role')}>Change role</Button>
            <Button variant="secondary" loading={act.isPending} onClick={() => act.mutate({ path: 'reset-password' })}>Reset password</Button>
            {!isSelf && <Button variant="ghost" onClick={() => setMode('deactivate')}>Deactivate</Button>}
          </>}
          {u.status === 'DEACTIVATED' && <Button variant="secondary" loading={act.isPending} onClick={() => act.mutate({ path: 'activate' })}>Reactivate</Button>}
        </div>
      )}

      {(mode === 'approve' || mode === 'role') && (
        <div className="space-y-3 rounded-xl bg-ink/[0.03] p-3">
          <Field label="Role" hint={businessForRole(role) ? `Will only see ${BUSINESS_NAME[businessForRole(role)!]}` : 'Will see both businesses'}>
            <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option value="STORE_STAFF">Store staff</option>
              <option value="HOTEL_STAFF">Hotel staff</option>
              <option value="RENAMY_STAFF">Renamy staff</option>
              <option value="MANAGEMENT">Management</option>
              <option value="SUPER_ADMIN">Super Admin</option>
            </Select>
          </Field>
          <div className="flex gap-2">
            <Button loading={act.isPending} onClick={() => act.mutate({ path: mode === 'approve' ? 'approve' : 'role', body: { role, business: businessForRole(role) } })}>
              {mode === 'approve' ? 'Approve account' : 'Save role'}
            </Button>
            <Button variant="ghost" onClick={() => setMode(null)}>Cancel</Button>
          </div>
        </div>
      )}

      {(mode === 'reject' || mode === 'deactivate') && (
        <div className="space-y-3 rounded-xl bg-ink/[0.03] p-3">
          <Field label="Reason (optional)"><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></Field>
          {mode === 'reject' && <p className="text-xs text-ink/60">The photo is deleted when a request is rejected.</p>}
          <div className="flex gap-2">
            <Button variant="danger" loading={act.isPending} onClick={() => act.mutate({ path: mode, body: { reason: reason || undefined } })}>
              {mode === 'reject' ? 'Reject request' : 'Deactivate account'}
            </Button>
            <Button variant="ghost" onClick={() => setMode(null)}>Cancel</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
