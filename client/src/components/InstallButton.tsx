import { useState } from 'react';
import { useInstall } from '../lib/install';

export function InstallButton({ className = '' }: { className?: string }) {
  const install = useInstall();
  const [help, setHelp] = useState(false);
  if (!install.show) return null;

  async function onClick() {
    if (install.canPrompt) await install.prompt();
    else setHelp(true);
  }

  return (
    <>
      <button
        type="button"
        onClick={onClick}
        className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-brand px-3.5 py-1.5 text-sm font-semibold text-on-brand shadow-[0_6px_20px_-8px_var(--brand)] active:scale-95 ${className}`}
      >
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg> Install
      </button>
      {help && <InstallHelp ios={install.ios} onClose={() => setHelp(false)} />}
    </>
  );
}

function InstallHelp({ ios, onClose }: { ios: boolean; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/55 backdrop-blur-sm p-4 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Install Asher Reports"
        className="w-full max-w-sm rounded-[1.25rem] border border-line bg-surface p-5 text-left text-ink shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-base font-semibold">Install Asher Reports</h2>
        {ios ? (
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-ink/80">
            <li>Make sure this page is open in <b>Safari</b>.</li>
            <li>Tap the <b>Share</b> button (the square with an arrow pointing up).</li>
            <li>Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.</li>
          </ol>
        ) : (
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-ink/80">
            <li>This page needs to be open in the <b>Chrome</b> app. If you came from WhatsApp, tap the menu (⋮) and choose <b>Open in Chrome</b>.</li>
            <li>In Chrome, tap <b>Install app</b> here again.</li>
            <li>If nothing happens, tap Chrome's menu (⋮) and look for <b>Install app</b> or <b>Add to home screen</b>.</li>
          </ol>
        )}
        <button type="button" onClick={onClose} className="mt-5 w-full rounded-xl bg-ink/8 py-2.5 text-sm font-medium">Got it</button>
      </div>
    </div>
  );
}
