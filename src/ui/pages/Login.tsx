import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Shell } from '../App';
import { Button, Card, Field, inputCls, Notice } from '../kit';
import { useSession } from '../session';

export function Login() {
  const { adapter, who, loading, refresh } = useSession();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState('');
  const [params, setParams] = useSearchParams();
  const tokenHash = params.get('token_hash');
  if (!loading && who) return <Navigate to="/app" replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await adapter.signIn(email.trim(), password);
      await refresh();
      navigate('/app');
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }
  async function link() {
    if (!email.trim()) return setMsg({ tone: 'error', text: 'Enter your email address first.' });
    setBusy(true);
    try {
      await adapter.sendSignInLink(email.trim());
      setCodeSent(true);
      setMsg({ tone: 'success', text: `We sent a sign-in email to ${email.trim()}. Click the link, or type the 6-digit code from the email below.` });
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }
  async function useCode(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await adapter.verifySignInCode(email.trim(), code);
      await refresh();
      navigate('/app');
    } catch (err) {
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }
  async function finishLink() {
    if (!tokenHash) return;
    setBusy(true);
    setMsg(null);
    try {
      await adapter.verifySignInLink(tokenHash);
      await refresh();
      navigate('/app', { replace: true });
    } catch (err) {
      setParams({}, { replace: true });
      setMsg({ tone: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }
  if (tokenHash) {
    return (
      <Shell>
        <div className="mx-auto max-w-md px-4 py-12">
          <Card title="Finish signing in">
            <p className="mb-4 text-sm text-slate-600">Click the button to sign in to the District Facility Planner.</p>
            <Button variant="primary" onClick={finishLink} disabled={busy}>Sign in</Button>
          </Card>
        </div>
      </Shell>
    );
  }
  return (
    <Shell>
      <div className="mx-auto max-w-md px-4 py-12">
        <Card title="Sign in">
          <form onSubmit={submit} className="space-y-4">
            <Field label="Email" htmlFor="email"><input id="email" className={inputCls} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <Field label="Password" htmlFor="password" hint="First time? Use “Email me a sign-in link”, then set a password under Account."><input id="password" className={inputCls} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
            {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" type="submit" disabled={busy || !password}>Sign in</Button>
              <Button onClick={link} disabled={busy}>Email me a sign-in link</Button>
            </div>
          </form>
          {codeSent && (
            <form onSubmit={useCode} className="mt-6 space-y-3 border-t border-slate-100 pt-4">
              <Field label="Code from the email" htmlFor="code" hint="Use this if the link says it has expired. Some email security tools open links before you do."><input id="code" className={inputCls} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} /></Field>
              <Button variant="primary" type="submit" disabled={busy || code.replace(/\s/g, '').length < 6}>Sign in with code</Button>
            </form>
          )}
        </Card>
        <p className="mt-4 text-center text-xs text-slate-500">Access is set up by Tarkett Sports for each district. Ask your Tarkett Sports contact if you need an account.</p>
      </div>
    </Shell>
  );
}

export function SetPassword() {
  const { adapter } = useSession();
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  return (
    <div className="mx-auto max-w-md px-4 py-10">
      <Card title="Set a password">
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await adapter.setPassword(pw);
              setPw('');
              setMsg({ tone: 'success', text: 'Password saved. You can sign in with it next time.' });
            } catch (err) {
              setMsg({ tone: 'error', text: err instanceof Error ? err.message : String(err) });
            }
          }}
        >
          <Field label="New password" htmlFor="npw" hint="At least 10 characters."><input id="npw" className={inputCls} type="password" autoComplete="new-password" minLength={10} value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
          <Button variant="primary" type="submit" disabled={pw.length < 10}>Save password</Button>
        </form>
      </Card>
    </div>
  );
}
