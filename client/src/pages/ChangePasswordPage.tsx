import { useState, type FormEvent } from 'react';
import { Alert, Button, Card, Field, Input } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';

export function ChangePasswordForm({ forced, onDone }: { forced?: boolean; onDone?: () => void }) {
  const { setToken } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (next !== confirm) { setErrors({ confirm: 'Passwords do not match' }); return; }
    setBusy(true); setErrors({}); setMsg(null);
    try {
      const { accessToken } = await api<{ accessToken: string }>('/auth/change-password', { method: 'POST', json: { currentPassword: current, newPassword: next } });
      await setToken(accessToken);
      setCurrent(''); setNext(''); setConfirm('');
      setMsg({ tone: 'success', text: 'Password changed.' });
      onDone?.();
    } catch (err) {
      const e2 = err as ApiError;
      setErrors(e2.fieldErrors());
      setMsg({ tone: 'error', text: e2.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {forced && <Alert tone="info">Your password was reset. Please choose a new one to continue.</Alert>}
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <Field label={forced ? 'Temporary password' : 'Current password'} error={errors.currentPassword}>
        <Input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
      </Field>
      <Field label="New password" error={errors.newPassword} hint="At least 8 characters, with letters and numbers">
        <Input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required />
      </Field>
      <Field label="Confirm new password" error={errors.confirm}>
        <Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
      </Field>
      <Button type="submit" loading={busy} className="w-full">Change password</Button>
    </form>
  );
}

export function ForcedChangePasswordPage() {
  const { logout } = useAuth();
  return (
    <div className="flex min-h-full items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm space-y-4">
        <Card><h1 className="mb-4 text-lg font-semibold">Choose a new password</h1><ChangePasswordForm forced /></Card>
        <button onClick={logout} className="w-full text-center text-sm text-ink/60 underline">Sign out</button>
      </div>
    </div>
  );
}
