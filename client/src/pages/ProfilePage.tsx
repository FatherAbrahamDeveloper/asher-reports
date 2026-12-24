import { useEffect, useState } from 'react';
import { Card } from '../components/ui';
import { apiImage } from '../lib/api';
import { ROLE_LABEL, useAuth } from '../lib/auth';
import { ChangePasswordForm } from './ChangePasswordPage';

export function ProfilePage() {
  const { me, logout } = useAuth();
  const u = me!.user;
  const [photo, setPhoto] = useState<string | null>(null);

  useEffect(() => {
    if (!u.hasPhoto) return;
    let url: string | null = null;
    apiImage('/auth/me/photo').then((p) => { url = p; setPhoto(p); }).catch(() => undefined);
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [u.hasPhoto]);

  return (
    <div className="space-y-5">
      <h1 className="text-[1.75rem] font-semibold leading-tight sm:text-3xl">Profile</h1>
      <Card className="flex items-center gap-4">
        <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-full bg-ink/5 text-2xl font-semibold text-ink/40">
          {photo ? <img src={photo} alt="" className="size-full object-cover" /> : u.fullName[0]}
        </div>
        <div className="min-w-0 space-y-0.5">
          <div className="font-semibold">{u.fullName}</div>
          <div className="text-sm text-ink/60">{ROLE_LABEL[u.role]}{me!.businesses.length === 1 ? ` · ${me!.businesses[0].name}` : ''}</div>
          <div className="truncate text-sm text-ink/60">{[u.phone, u.username, u.email].filter(Boolean).join(' · ')}</div>
        </div>
      </Card>
      <Card>
        <h2 className="mb-4 font-semibold">Change password</h2>
        <ChangePasswordForm />
      </Card>
      <button onClick={logout} className="w-full rounded-xl border border-ink/15 bg-surface py-3 font-medium md:hidden">Sign out</button>
    </div>
  );
}
