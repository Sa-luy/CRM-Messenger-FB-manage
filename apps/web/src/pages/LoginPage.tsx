import { useEffect, useState } from 'react';
import { api, auth } from '../api/client';
import { useStore } from '../store/store';

export default function LoginPage() {
  const login = useStore((s) => s.login);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // back from "Đăng nhập bằng Facebook": ?fbcode=… (one-time) or ?fbError=…
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const code = q.get('fbcode');
    if (q.get('fbError')) setError(q.get('fbError')!);
    if (q.toString()) history.replaceState(null, '', '/login');
    if (code) {
      setBusy(true);
      api<{ token: string }>('/facebook-login/exchange', { method: 'POST', json: { code } })
        .then((r) => { auth.set(r.token); location.href = '/inbox'; })
        .catch((x) => { setError(x.message); setBusy(false); });
    }
  }, []);

  async function withFacebook() {
    setError('');
    try { const r = await api<{ url: string }>('/facebook-login/login-url'); location.href = r.url; }
    catch (x: any) { setError(x.message); }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await login(email, password);
      location.href = '/inbox';
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <form className="card login-card" onSubmit={submit}>
        <img className="login-logo" src="/logo.png" alt="" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
        <h2>Đăng nhập Hộp thư</h2>
        <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus required /></label>
        <label>Mật khẩu<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        {error && <div className="error">{error}</div>}
        <button className="btn primary" disabled={busy}>{busy ? 'Đang đăng nhập…' : 'Đăng nhập'}</button>
        <div className="login-or">hoặc</div>
        <button type="button" className="btn fb" disabled={busy} onClick={withFacebook}>Đăng nhập bằng Facebook</button>
      </form>
    </div>
  );
}
