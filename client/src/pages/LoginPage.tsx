import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { Alert, Button, Card, Field, Input, Logo } from '../components/ui';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { InstallButton } from '../components/InstallButton';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<{ msg: string; tone: 'error' | 'info' } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(identifier, password);
      navigate('/', { replace: true });
    } catch (err) {
      const e2 = err as ApiError;
      setError({ msg: e2.message, tone: e2.code === 'ACCOUNT_PENDING' ? 'info' : 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex justify-end"><InstallButton /></div>
        <Logo className="justify-center" />
        <Card>
          <form onSubmit={submit} className="space-y-4">
            <h1 className="text-lg font-semibold">Sign in</h1>
            {error && <Alert tone={error.tone}>{error.msg}</Alert>}
            <Field label="Phone number, username or email">
              <Input value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" autoCapitalize="none" required />
            </Field>
            <Field label="Password">
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            </Field>
            <Button type="submit" loading={busy} className="w-full">Sign in</Button>
          </form>
        </Card>
        <p className="text-center text-sm text-ink/70">
          New staff? <Link to="/signup" className="font-medium text-ink underline">Create an account</Link>
        </p>
        <p className="text-center text-xs text-ink/50">Forgot your password? Ask the Super Admin to reset it.</p>
      </div>
    </div>
  );
}
