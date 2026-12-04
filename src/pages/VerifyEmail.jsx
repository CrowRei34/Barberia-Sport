import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { ROUTES } from '../routes.js';
import { api } from '../api.js';

// Opened from the emailed confirmation link: /account/verify?token=…&redirect=…
export default function VerifyEmail({ t }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get('token') || '';
  // Only honour a same-site relative redirect (e.g. back to checkout).
  const rawRedirect = params.get('redirect') || '';
  const redirect = /^\/(?!\/)[^\s]*$/.test(rawRedirect) ? rawRedirect : null;
  const [state, setState] = useState('verifying'); // verifying | done | invalid
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    if (!token) { setState('invalid'); return; }
    api.post('/api/account/verify', { token })
      .then(() => {
        setState('done');
        // Verifying signs the user in; send them back where they started
        // (e.g. checkout), so account creation doesn't interrupt a purchase.
        if (redirect) setTimeout(() => navigate(redirect), 1200);
      })
      .catch(() => setState('invalid'));
  }, [token]);

  if (state === 'verifying') {
    return (
      <div className="page account-page">
        <h1 className="page-title">{t.account.verifyingTitle}</h1>
      </div>
    );
  }
  if (state === 'invalid') {
    return (
      <div className="page account-page">
        <h1 className="page-title">{t.account.verifiedTitle}</h1>
        <p className="form-error" role="alert">{t.account.verifyInvalid}</p>
        <Link to={ROUTES.account} className="btn btn-gold">{t.account.backToSignIn}</Link>
      </div>
    );
  }
  return (
    <div className="page account-page">
      <h1 className="page-title">{t.account.verifiedTitle}</h1>
      <p className="form-notice" role="status">{t.account.verifiedBody}</p>
      <Link to={redirect || ROUTES.account} className="btn btn-gold">
        {redirect ? t.account.continueToCheckout : t.account.goToAccount}
      </Link>
    </div>
  );
}
