import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
    AUTH_EVENT,
    LIMIT_EVENT,
    RECOVERY_EVENT,
    authClient,
    onUserChange,
    sendPasswordReset,
    setNewPassword,
    signIn,
    signOut,
    signUp,
} from './authSession';

/**
 * The header's account button and the sign-in dialog. The dialog also opens on its own
 * when an action needs an account (the server answered 401), and a notice shows when
 * the day's AI calls on the app's keys are used up (429).
 */

const overlay = {
    position: 'fixed', inset: 0, zIndex: 100000, background: 'rgba(2, 6, 23, 0.62)',
    display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
};
const card = {
    width: 'min(420px, 100%)', background: '#0f172a', color: '#e2e8f0', borderRadius: 16,
    border: '1px solid rgba(148, 163, 184, 0.25)', boxShadow: '0 24px 60px rgba(0,0,0,0.45)', padding: '22px 22px 18px',
    fontFamily: 'inherit',
};
const input = {
    width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 10, marginTop: 6,
    border: '1px solid rgba(148, 163, 184, 0.35)', background: '#020617', color: '#e2e8f0', fontSize: 14,
};
const primary = {
    width: '100%', padding: '11px 14px', borderRadius: 10, border: 'none', cursor: 'pointer', fontWeight: 700,
    background: 'linear-gradient(135deg, #2563eb, #7c3aed)', color: '#fff', fontSize: 14, marginTop: 14,
};
const link = { background: 'none', border: 'none', color: '#93c5fd', cursor: 'pointer', padding: 0, fontSize: 13 };

export default function AuthControls({ className }) {
    const [user, setUser] = useState(null);
    const [available, setAvailable] = useState(true);
    const [open, setOpen] = useState(false);
    const [mode, setMode] = useState('signin'); // signin | signup | reset | newpass
    const [reason, setReason] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [done, setDone] = useState('');
    const [limitNote, setLimitNote] = useState('');
    const emailRef = useRef(null);

    useEffect(() => {
        authClient().catch(() => setAvailable(false));
        const stop = onUserChange(setUser);
        const onNeeded = (e) => {
            setReason(e.detail?.error || 'Sign in to continue.');
            setMode('signin');
            setError('');
            setDone('');
            setOpen(true);
        };
        const onLimit = (e) => setLimitNote(e.detail?.error || "Today's AI calls are used up.");
        const onRecovery = () => { setMode('newpass'); setError(''); setDone(''); setPassword(''); setOpen(true); };
        window.addEventListener(AUTH_EVENT, onNeeded);
        window.addEventListener(LIMIT_EVENT, onLimit);
        window.addEventListener(RECOVERY_EVENT, onRecovery);
        return () => {
            stop();
            window.removeEventListener(AUTH_EVENT, onNeeded);
            window.removeEventListener(LIMIT_EVENT, onLimit);
            window.removeEventListener(RECOVERY_EVENT, onRecovery);
        };
    }, []);

    useEffect(() => {
        if (!open) return undefined;
        const t = setTimeout(() => emailRef.current?.focus(), 30);
        const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
        window.addEventListener('keydown', onKey);
        return () => { clearTimeout(t); window.removeEventListener('keydown', onKey); };
    }, [open]);

    // a signed-in user does not need the dialog
    useEffect(() => { if (user && open && (mode === 'signin' || mode === 'signup')) setOpen(false); }, [user, open, mode]);

    const submit = async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        setDone('');
        try {
            if (mode === 'signin') {
                await signIn(email, password);
            } else if (mode === 'signup') {
                if (password.length < 8) throw new Error('Use at least 8 characters for the password.');
                const { needsConfirmation } = await signUp(email, password);
                if (needsConfirmation) setDone('Check your email and open the link to confirm your account, then sign in.');
            } else if (mode === 'newpass') {
                if (password.length < 8) throw new Error('Use at least 8 characters for the password.');
                await setNewPassword(password);
                setDone('Your new password is set. You are signed in.');
            } else {
                await sendPasswordReset(email);
                setDone('If an account uses that email, a link to set a new password is on its way.');
            }
        } catch (err) {
            const msg = String(err?.message || err);
            setError(/invalid login/i.test(msg) ? 'Email or password is not right.' : /not confirmed/i.test(msg) ? 'Confirm your email first: open the link we sent you.' : msg);
        } finally {
            setBusy(false);
        }
    };

    if (!available) return null;

    const title = mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create your account' : mode === 'newpass' ? 'Choose a new password' : 'Reset your password';

    return (
        <>
            {user ? (
                <button type="button" className={className} onClick={() => signOut()} title={`Signed in as ${user.email}. Click to sign out.`}>
                    <i className="ri-user-3-line" style={{ fontSize: '14px' }} />
                    <span style={{ maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{user.email}</span>
                </button>
            ) : (
                <button type="button" className={className} onClick={() => { setReason(''); setMode('signin'); setOpen(true); }} title="Sign in or create an account">
                    <i className="ri-login-box-line" style={{ fontSize: '14px' }} />
                    <span>Sign in</span>
                </button>
            )}

            {limitNote && createPortal(
                <div role="status" style={{ position: 'fixed', bottom: 18, left: '50%', transform: 'translateX(-50%)', zIndex: 100001, maxWidth: 'min(560px, 92vw)', background: '#7c2d12', color: '#fff7ed', padding: '10px 14px', borderRadius: 12, fontSize: 13, boxShadow: '0 10px 30px rgba(0,0,0,0.35)', display: 'flex', gap: 12, alignItems: 'center' }}>
                    <span>{limitNote}</span>
                    <button type="button" onClick={() => setLimitNote('')} style={{ ...link, color: '#fed7aa' }} aria-label="Dismiss">Close</button>
                </div>,
                document.body,
            )}

            {open && createPortal(
                <div style={overlay} onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
                    <form style={card} onSubmit={submit} role="dialog" aria-modal="true" aria-labelledby="boqflow-auth-title">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <h2 id="boqflow-auth-title" style={{ margin: 0, fontSize: 19 }}>{title}</h2>
                            <button type="button" onClick={() => setOpen(false)} style={{ ...link, color: '#94a3b8', fontSize: 20 }} aria-label="Close">×</button>
                        </div>
                        {reason && mode === 'signin' && <p style={{ margin: '10px 0 0', fontSize: 13, color: '#cbd5e1' }}>{reason}</p>}
                        {mode !== 'newpass' && (
                            <label style={{ display: 'block', marginTop: 14, fontSize: 13, color: '#94a3b8' }}>
                                Email
                                <input ref={emailRef} style={input} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
                            </label>
                        )}
                        {mode !== 'reset' && (
                            <label style={{ display: 'block', marginTop: 12, fontSize: 13, color: '#94a3b8' }}>
                                Password
                                <input style={input} type="password" autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} required minLength={mode === 'signin' ? undefined : 8} value={password} onChange={(e) => setPassword(e.target.value)} />
                            </label>
                        )}
                        {error && <p role="alert" style={{ margin: '10px 0 0', fontSize: 13, color: '#fca5a5' }}>{error}</p>}
                        {done && <p role="status" style={{ margin: '10px 0 0', fontSize: 13, color: '#86efac' }}>{done}</p>}
                        <button type="submit" style={{ ...primary, opacity: busy ? 0.7 : 1 }} disabled={busy}>
                            {busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : mode === 'newpass' ? 'Save the password' : 'Send the link'}
                        </button>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12 }}>
                            {mode === 'signin' ? (
                                <>
                                    <button type="button" style={link} onClick={() => { setMode('signup'); setError(''); setDone(''); }}>Create an account</button>
                                    <button type="button" style={link} onClick={() => { setMode('reset'); setError(''); setDone(''); }}>Forgot password?</button>
                                </>
                            ) : mode === 'newpass' ? null : (
                                <button type="button" style={link} onClick={() => { setMode('signin'); setError(''); setDone(''); }}>I have an account: sign in</button>
                            )}
                        </div>
                    </form>
                </div>,
                document.body,
            )}
        </>
    );
}
