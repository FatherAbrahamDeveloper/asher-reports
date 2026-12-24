import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { Alert, Button, Card, Field, Input, Logo } from '../components/ui';
import { PhotoCapture, type CapturedPhoto } from '../components/PhotoCapture';
import { api, ApiError } from '../lib/api';
import type { Business } from '../lib/auth';
import { BRAND } from '../lib/brand';

type Form = { fullName: string; phone: string; username: string; email: string; password: string; confirm: string; business: '' | Business };
const empty: Form = { fullName: '', phone: '', username: '', email: '', password: '', confirm: '', business: '' };

export function SignupPage() {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [form, setForm] = useState<Form>(empty);
  const [consent, setConsent] = useState(false);
  const [photo, setPhoto] = useState<CapturedPhoto | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  function checkDetails(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (form.fullName.trim().length < 3) errs.fullName = 'Enter your full name';
    if (!form.phone && !form.username && !form.email) errs.phone = 'Enter a phone number, username or email';
    if (form.password.length < 8 || !/[A-Za-z]/.test(form.password) || !/\d/.test(form.password)) errs.password = 'At least 8 characters, with letters and numbers';
    if (form.password !== form.confirm) errs.confirm = 'Passwords do not match';
    if (!form.business) errs.business = 'Choose where you work';
    setErrors(errs);
    if (!Object.keys(errs).length) setStep(2);
  }

  async function submit() {
    if (!photo) return;
    setBusy(true);
    setError(null);
    try {
      await api('/auth/signup', {
        method: 'POST',
        json: {
          fullName: form.fullName, phone: form.phone, username: form.username, email: form.email,
          password: form.password, business: form.business, photo: photo.dataUrl, photoFaceChecked: photo.faceChecked, consent,
        },
      });
      setDone(true);
    } catch (err) {
      const e2 = err as ApiError;
      setError(e2.message);
      const fe = e2.fieldErrors?.() ?? {};
      if (Object.keys(fe).some((k) => ['fullName', 'phone', 'username', 'email', 'password'].includes(k))) { setErrors(fe); setStep(1); }
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Shell>
        <Card className="space-y-3 text-center">
          <h1 className="text-lg font-semibold">Account created</h1>
          <p className="text-ink/70">The Super Admin needs to approve your account. You can sign in once it's approved.</p>
          <Link to="/login" className="inline-block font-medium underline">Back to sign in</Link>
        </Card>
      </Shell>
    );
  }

  return (
    <Shell>
      <div className="mb-3 flex justify-center gap-2 text-xs text-ink/60">
        {['Details', 'Consent', 'Photo'].map((s, i) => (
          <span key={s} className={`rounded-full px-2.5 py-1 ${step === i + 1 ? 'bg-brand text-on-brand' : 'bg-ink/5'}`}>{i + 1}. {s}</span>
        ))}
      </div>
      <Card>
        {step === 1 && (
          <form onSubmit={checkDetails} className="space-y-4" noValidate>
            <h1 className="text-lg font-semibold">Create your staff account</h1>
            {error && <Alert>{error}</Alert>}
            <Field label="Full name" error={errors.fullName}><Input value={form.fullName} onChange={set('fullName')} autoComplete="name" /></Field>
            <Field label="Phone number" error={errors.phone} hint="You can sign in with your phone, username or email. Fill at least one.">
              <Input type="tel" inputMode="tel" value={form.phone} onChange={set('phone')} autoComplete="tel" placeholder="0803 000 0000" />
            </Field>
            <Field label="Username (optional)" error={errors.username}><Input value={form.username} onChange={set('username')} autoCapitalize="none" /></Field>
            <Field label="Email (optional)" error={errors.email}><Input type="email" value={form.email} onChange={set('email')} autoCapitalize="none" /></Field>
            <Field label="Where do you work?" error={errors.business}>
              <div className="grid gap-2">
                {(['STORE', 'HOTEL', 'RENAMY'] as const).map((code) => (
                  <button key={code} type="button" onClick={() => setForm({ ...form, business: code })}
                    className={`flex min-h-16 items-center gap-3 rounded-xl border-2 bg-surface px-3 text-left text-sm font-medium ${form.business === code ? 'border-brand ring-2 ring-brand/20' : 'border-ink/10'}`}>
                    <img src={BRAND[code].logo} alt="" className="h-10 w-20 object-contain" />
                    <span>{code === 'RENAMY' ? 'Renamy core staff' : BRAND[code].name}</span>
                  </button>
                ))}
              </div>
            </Field>
            <Field label="Password" error={errors.password} hint="At least 8 characters, with letters and numbers">
              <Input type="password" value={form.password} onChange={set('password')} autoComplete="new-password" />
            </Field>
            <Field label="Confirm password" error={errors.confirm}><Input type="password" value={form.confirm} onChange={set('confirm')} autoComplete="new-password" /></Field>
            <Button type="submit" className="w-full">Continue</Button>
          </form>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <h1 className="text-lg font-semibold">Profile photo consent</h1>
            <p className="text-sm text-ink/75">
              We'll take one photo of your face for your staff profile, so management can see who each account belongs to.
              It is not used for sign-in, attendance or tracking. It is stored securely, only the Super Admin and management can see it,
              and it is deleted if your account request is turned down or you ask for it to be removed.
            </p>
            <label className="flex items-start gap-3 rounded-xl border border-ink/15 p-3">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1 size-5" />
              <span className="text-sm">I agree to my photo being taken and stored for my staff profile.</span>
            </label>
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={() => setStep(1)}>Back</Button>
              <Button type="button" className="flex-1" disabled={!consent} onClick={() => setStep(3)}>Continue</Button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <h1 className="text-lg font-semibold">Take your photo</h1>
            <p className="text-sm text-ink/70">Face the camera in good light. Only you should be in the photo.</p>
            {error && <Alert>{error}</Alert>}
            <PhotoCapture value={photo} onChange={setPhoto} />
            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={() => setStep(2)}>Back</Button>
              <Button type="button" className="flex-1" disabled={!photo} loading={busy} onClick={submit}>Create account</Button>
            </div>
          </div>
        )}
      </Card>
      <p className="mt-6 text-center text-sm text-ink/70">Already have an account? <Link to="/login" className="font-medium underline">Sign in</Link></p>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-full justify-center px-4 py-8">
      <div className="w-full max-w-md">
        <Logo className="mb-5 justify-center" />
        {children}
      </div>
    </div>
  );
}
