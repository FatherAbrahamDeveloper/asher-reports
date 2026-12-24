import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { Alert, Button, Card, Field, Input, Logo, ModeToggle } from '../components/ui';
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
    <div className="brand-glow relative flex min-h-full flex-col px-5 pb-8" style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))' }}>
      <div className="flex items-center justify-end gap-2">
        <InstallButton />
        <ModeToggle />
      </div>
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center gap-8 py-8">
        <div className="space-y-5">
          <Logo />
          <div>
            <h1 className="text-[2rem] font-semibold leading-[1.1]">Sign in to send today's report</h1>
            <p className="mt-2 text-ink/60">Renamy, Asher Superstores and Asher Hotel and Suites.</p>
          </div>
        </div>
        <Card className="p-5 sm:p-6">
          <form onSubmit={submit} className="space-y-4">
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
        <div className="space-y-2 text-center text-sm">
          <p className="text-ink/70">New staff? <Link to="/signup" className="font-semibold text-brand underline-offset-4 hover:underline">Create an account</Link></p>
          <p className="text-xs text-ink/45">Forgot your password? Ask the Super Admin to reset it.</p>
        </div>
      </div>
    </div>
  );
}
