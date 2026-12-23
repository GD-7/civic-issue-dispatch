import React, { useState, useEffect, useRef } from 'react';
import { loginUser, registerUser } from '../services/api';
import { User, Shield, AlertCircle, X, CheckCircle2, Eye, EyeOff, ArrowRight, Clock, Check, Loader2 } from 'lucide-react';

// Default initial accounts so user never has to remember passwords
const DEFAULT_SAVED_ACCOUNTS = [
  {
    name: 'Gunangka Das',
    email: 'gunangka.citizen@fixpoint.org',
    password: 'password123',
    role: 'citizen',
  },
  {
    name: 'Municipal Dispatcher',
    email: 'admin.dispatch@city.gov.in',
    password: 'adminpass123',
    role: 'admin',
  },
];

const DEFAULT_EMAILS = new Set(DEFAULT_SAVED_ACCOUNTS.map((a) => a.email.toLowerCase()));
const EMPTY_DRAFT = { name: '', email: '', password: '' };

export default function AuthModal({ isOpen, onClose, onAuthSuccess }) {
  const [role, setRole] = useState('citizen'); // 'citizen' or 'admin'
  const [isRegister, setIsRegister] = useState(false);
  // Keep separate form drafts for Citizen Portal and Official / Admin so typing never bleeds across portals
  const [drafts, setDrafts] = useState({
    citizen: { ...EMPTY_DRAFT },
    admin: { ...EMPTY_DRAFT },
  });
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [savedAccounts, setSavedAccounts] = useState([]);
  const [selectedAccountEmail, setSelectedAccountEmail] = useState('');
  const closeTimerRef = useRef(null);

  const activeDraft = drafts[role] || EMPTY_DRAFT;
  const { name, email, password } = activeDraft;

  const updateActiveDraft = (patch, targetRole = role) => {
    setDrafts((prev) => ({
      ...prev,
      [targetRole]: { ...(prev[targetRole] || EMPTY_DRAFT), ...patch },
    }));
  };

  const resetAllDrafts = () => {
    setDrafts({
      citizen: { ...EMPTY_DRAFT },
      admin: { ...EMPTY_DRAFT },
    });
  };

  const loadSavedAccounts = () => {
    try {
      const stored = localStorage.getItem('fixpoint_saved_accounts');
      if (stored) {
        setSavedAccounts(JSON.parse(stored));
      } else {
        setSavedAccounts(DEFAULT_SAVED_ACCOUNTS);
        localStorage.setItem('fixpoint_saved_accounts', JSON.stringify(DEFAULT_SAVED_ACCOUNTS));
      }
    } catch {
      setSavedAccounts(DEFAULT_SAVED_ACCOUNTS);
    }
  };

  // Reset transient auth state whenever the modal opens or closes
  useEffect(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }

    setLoading(false);
    setError('');
    setSuccessMsg('');
    setSelectedAccountEmail('');

    if (isOpen) {
      loadSavedAccounts();
    } else {
      resetAllDrafts();
      setShowPassword(false);
    }

    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  // Persist account to saved accounts list safely (up to 5 per portal role so they never overwrite each other)
  const recordSavedAccount = (acc) => {
    try {
      const normalizedRole = acc.role === 'admin' ? 'admin' : 'citizen';
      const normalizedAcc = { ...acc, role: normalizedRole };
      setSavedAccounts((prev) => {
        const withoutDup = prev.filter((a) => a.email.toLowerCase() !== normalizedAcc.email.toLowerCase());
        const sameRole = [
          normalizedAcc,
          ...withoutDup.filter((a) => (a.role === 'admin' ? 'admin' : 'citizen') === normalizedRole),
        ].slice(0, 5);
        const otherRole = withoutDup.filter((a) => (a.role === 'admin' ? 'admin' : 'citizen') !== normalizedRole);
        const updated = [...sameRole, ...otherRole];
        localStorage.setItem('fixpoint_saved_accounts', JSON.stringify(updated));
        return updated;
      });
    } catch (err) {
      console.warn('Failed to save account locally:', err);
    }
  };

  // Show only saved logins belonging to the active portal (Citizen vs Municipal / Admin)
  const visibleSavedAccounts = savedAccounts.filter(
    (a) => (a.role === 'admin' ? 'admin' : 'citizen') === role
  );

  const removeSavedAccount = (targetEmail) => {
    setSavedAccounts((prev) => {
      const updated = prev.filter((a) => a.email !== targetEmail);
      localStorage.setItem('fixpoint_saved_accounts', JSON.stringify(updated));
      return updated;
    });
    if (selectedAccountEmail === targetEmail) {
      setSelectedAccountEmail('');
    }
  };

  const completeAuthentication = (user, delayMs = 60) => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
    }
    resetAllDrafts();
    setShowPassword(false);
    if (delayMs <= 0) {
      setLoading(false);
      onAuthSuccess(user);
      onClose();
      return;
    }
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      setLoading(false);
      onAuthSuccess(user);
      onClose();
    }, delayMs);
  };

  // Switch between Citizen Portal and Official / Admin without bleeding form values or errors
  const switchPortalRole = (nextRole) => {
    if (nextRole === role || loading) return;
    setRole(nextRole);
    setError('');
    setSuccessMsg('');
    setSelectedAccountEmail('');
    setShowPassword(false);
  };

  // One-Tap Direct Login for Saved Accounts
  const handleDirectLogin = async (acc) => {
    if (loading) return;
    const targetRole = acc.role === 'admin' ? 'admin' : 'citizen';
    setRole(targetRole);
    updateActiveDraft(
      { name: acc.name || '', email: acc.email, password: acc.password || '' },
      targetRole
    );
    setIsRegister(false);
    setError('');
    setSelectedAccountEmail(acc.email);

    // If password is not stored for this account yet, prompt user to enter it once
    if (!acc.password) {
      setError(`Please enter the password for ${acc.name} to sign in.`);
      setLoading(false);
      return;
    }

    setLoading(true);
    setSuccessMsg(`Signing in as ${acc.name}...`);

    try {
      let authResult;
      try {
        // Attempt direct login
        authResult = await loginUser(acc.email, acc.password);
      } catch (loginErr) {
        // Auto-seed fallback ONLY for the built-in default demo accounts (avoids slow double round-trips for normal accounts)
        const errMsg = (loginErr.message || '').toLowerCase();
        const isDefaultDemo = DEFAULT_EMAILS.has(acc.email.toLowerCase());
        if (isDefaultDemo && (errMsg.includes('not found') || errMsg.includes('invalid credentials'))) {
          try {
            authResult = await registerUser(
              acc.name || (targetRole === 'admin' ? 'Municipal Dispatcher' : 'Citizen User'),
              acc.email,
              acc.password,
              targetRole
            );
          } catch {
            throw loginErr;
          }
        } else {
          throw loginErr;
        }
      }

      // Record / refresh account in recent logins with confirmed credentials
      recordSavedAccount({
        name: authResult.user.name || acc.name,
        email: acc.email,
        password: acc.password,
        role: authResult.user.role || targetRole,
      });

      setSuccessMsg(`Welcome back, ${authResult.user.name}!`);
      completeAuthentication(authResult.user, 50);
    } catch (err) {
      setSuccessMsg('');
      setError(err.message || 'Direct sign-in failed. Please verify credentials.');
      setLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setError('');
    setSuccessMsg('');
    setLoading(true);

    try {
      if (isRegister) {
        if (!name.trim()) throw new Error('Please enter your full name');
        const data = await registerUser(name.trim(), email.trim(), password, role);

        // Remember account under its own portal role
        recordSavedAccount({ name: data.user.name, email: data.user.email, password, role: data.user.role || role });

        setSuccessMsg(`Welcome, ${data.user.name}! Your account is active.`);
        completeAuthentication(data.user, 80);
      } else {
        const data = await loginUser(email.trim(), password);

        // Remember account under its actual role from backend
        recordSavedAccount({
          name: data.user.name,
          email: data.user.email,
          password,
          role: data.user.role || role
        });

        setSuccessMsg(`Welcome back, ${data.user.name}!`);
        completeAuthentication(data.user, 60);
      }
    } catch (err) {
      setSuccessMsg('');
      setError(err.message || 'Authentication failed. Please verify credentials.');
      setLoading(false);
    }
  };

  return (
    <div className="newgen-modal-overlay" onClick={onClose}>
      <div className="newgen-auth-container" onClick={(e) => e.stopPropagation()}>
        {/* Glow ambient background effects */}
        <div className={`ambient-glow ${role === 'admin' ? 'admin-glow' : 'citizen-glow'}`}></div>

        {/* Modal Close */}
        <button className="newgen-close-button" onClick={onClose} title="Close">
          <X size={18} />
        </button>

        {/* Brand Header */}
        <div className="newgen-auth-header">
          <div className="newgen-icon-halo">
            {role === 'citizen' ? <User size={26} className="halo-icon" /> : <Shield size={26} className="halo-icon admin" />}
          </div>
          <h3>{role === 'citizen' ? 'Citizen Operations' : 'Municipal Control Room'}</h3>
          <p>
            {role === 'citizen'
              ? 'Report neighborhood road hazards & track live fixes'
              : 'Triage civic reports, dispatch work crews & update status'}
          </p>
        </div>

        {/* 3D Segmented Role Selector */}
        <div className="newgen-role-switch">
          <button
            type="button"
            className={`role-pill-btn ${role === 'citizen' ? 'active-citizen' : ''}`}
            onClick={() => switchPortalRole('citizen')}
          >
            <User size={15} /> Citizen Portal
          </button>
          <button
            type="button"
            className={`role-pill-btn ${role === 'admin' ? 'active-admin' : ''}`}
            onClick={() => switchPortalRole('admin')}
          >
            <Shield size={15} /> Official / Admin
          </button>
        </div>

        {/* Mode Selector: Sign In / Create Account */}
        <div className="newgen-mode-tabs">
          <button
            type="button"
            className={`mode-tab-item ${!isRegister ? 'selected' : ''}`}
            onClick={() => {
              setIsRegister(false);
              setError('');
            }}
          >
            Sign In
          </button>
          <button
            type="button"
            className={`mode-tab-item ${isRegister ? 'selected' : ''}`}
            onClick={() => {
              setIsRegister(true);
              setError('');
              setSelectedAccountEmail('');
            }}
          >
            Create Account
          </button>
        </div>

        {/* Saved Accounts Auto-Suggest Quick Switcher (Filtered Strictly by Active Portal) */}
        {!isRegister && visibleSavedAccounts.length > 0 && (
          <div className="saved-accounts-wrapper">
            <div className="saved-accounts-label">
              <Clock size={12} />
              <span>
                {role === 'admin' ? 'SAVED OFFICIAL LOGINS' : 'SAVED CITIZEN LOGINS'} (ONE-TAP SIGN IN)
              </span>
            </div>
            <div className="saved-accounts-list">
              {visibleSavedAccounts.map((acc) => {
                const isSelected = selectedAccountEmail.toLowerCase() === acc.email.toLowerCase();
                const isLoggingInThis = loading && isSelected;
                return (
                  <div
                    key={acc.email}
                    className={`saved-account-chip ${isSelected ? 'active' : ''} ${isLoggingInThis ? 'logging-in' : ''}`}
                    onClick={() => handleDirectLogin(acc)}
                    title={`Click to sign in instantly as ${acc.name}`}
                  >
                    <div className={`saved-chip-avatar ${acc.role}`}>
                      {acc.role === 'admin' ? <Shield size={12} /> : <User size={12} />}
                    </div>
                    <div className="saved-chip-details">
                      <div className="saved-chip-header">
                        <strong className="saved-chip-name">{acc.name}</strong>
                        <span className={`saved-chip-role-badge ${acc.role}`}>
                          {acc.role === 'admin' ? 'Official' : 'Citizen'}
                        </span>
                      </div>
                      <span className="saved-chip-email">{acc.email}</span>
                    </div>
                    {isLoggingInThis ? (
                      <span className="saved-chip-status logging">
                        <Loader2 size={13} className="spin-icon" />
                      </span>
                    ) : (
                      <span className="saved-chip-status action">
                        <ArrowRight size={13} />
                      </span>
                    )}
                    <button
                      type="button"
                      className="saved-chip-remove"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeSavedAccount(acc.email);
                      }}
                      title="Remove saved account"
                    >
                      <X size={11} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {error && (
          <div className="newgen-alert error">
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div className="newgen-alert success">
            <CheckCircle2 size={16} />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Interactive Form */}
        <form onSubmit={handleSubmit} className="newgen-form" autoComplete="off">
          {isRegister && (
            <div className="newgen-input-group">
              <label>FULL NAME</label>
              <div className="input-with-icon">
                <input
                  key={`name-${role}`}
                  name={`fixpoint-name-${role}`}
                  type="text"
                  autoComplete="off"
                  placeholder={role === 'citizen' ? 'e.g. Gunangka Das' : 'e.g. Officer Name'}
                  value={name}
                  onChange={(e) => updateActiveDraft({ name: e.target.value })}
                  required={isRegister}
                />
              </div>
            </div>
          )}

          <div className="newgen-input-group">
            <label>EMAIL ADDRESS</label>
            <div className="input-with-icon">
              <input
                key={`email-${role}`}
                name={`fixpoint-email-${role}`}
                type="email"
                autoComplete="off"
                placeholder={role === 'citizen' ? 'yourname@gmail.com' : 'officer@city.gov.in'}
                value={email}
                onChange={(e) => {
                  updateActiveDraft({ email: e.target.value });
                  setSelectedAccountEmail('');
                }}
                required
              />
            </div>
          </div>

          <div className="newgen-input-group">
            <label>PASSWORD</label>
            <div className="input-with-icon password-input-wrapper">
              <input
                key={`password-${role}`}
                name={`fixpoint-password-${role}`}
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="••••••••••••"
                value={password}
                onChange={(e) => updateActiveDraft({ password: e.target.value })}
                required
              />
              <button
                type="button"
                className="password-toggle-eye"
                onClick={() => setShowPassword(!showPassword)}
                title={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            className={`newgen-submit-btn ${role === 'admin' ? 'admin-btn' : ''}`}
            disabled={loading}
          >
            {loading ? (
              <span className="flex items-center gap-2">Authenticating...</span>
            ) : isRegister ? (
              <span>Create {role === 'admin' ? 'Official' : 'Citizen'} Account <ArrowRight size={16} className="inline ml-1" /></span>
            ) : (
              <span>Sign In to Fixpoint <ArrowRight size={16} className="inline ml-1" /></span>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
