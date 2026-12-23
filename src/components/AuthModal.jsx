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

export default function AuthModal({ isOpen, onClose, onAuthSuccess }) {
  const [role, setRole] = useState('citizen'); // 'citizen' or 'admin'
  const [isRegister, setIsRegister] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [savedAccounts, setSavedAccounts] = useState([]);
  const [selectedAccountEmail, setSelectedAccountEmail] = useState('');
  const closeTimerRef = useRef(null);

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
    }

    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  // Persist account to saved accounts list safely using functional update
  const recordSavedAccount = (acc) => {
    try {
      setSavedAccounts((prev) => {
        const filtered = prev.filter((a) => a.email.toLowerCase() !== acc.email.toLowerCase());
        const updated = [acc, ...filtered].slice(0, 5); // Keep up to 5 recent accounts
        localStorage.setItem('fixpoint_saved_accounts', JSON.stringify(updated));
        return updated;
      });
    } catch (err) {
      console.warn('Failed to save account locally:', err);
    }
  };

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

  const completeAuthentication = (user, delayMs = 200) => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      setLoading(false);
      onAuthSuccess(user);
      onClose();
    }, delayMs);
  };

  // One-Tap Direct Login for Saved Accounts
  const handleDirectLogin = async (acc) => {
    if (loading) return;
    setRole(acc.role || 'citizen');
    setEmail(acc.email);
    setPassword(acc.password || '');
    setName(acc.name || '');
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
        // Fallback: If user not yet seeded in MongoDB (e.g. default demo accounts), auto-register seamlessly
        const errMsg = (loginErr.message || '').toLowerCase();
        if (errMsg.includes('not found') || errMsg.includes('invalid credentials')) {
          try {
            authResult = await registerUser(
              acc.name || (acc.role === 'admin' ? 'Municipal Dispatcher' : 'Citizen User'),
              acc.email,
              acc.password,
              acc.role || 'citizen'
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
        role: authResult.user.role || acc.role,
      });

      setSuccessMsg(`Welcome back, ${authResult.user.name}!`);
      completeAuthentication(authResult.user, 200);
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
        const data = await registerUser(name, email, password, role);

        // Remember account
        recordSavedAccount({ name, email, password, role });

        setSuccessMsg(`Welcome, ${data.user.name}! Your account is active.`);
        completeAuthentication(data.user, 450);
      } else {
        const data = await loginUser(email, password);

        // Remember account
        recordSavedAccount({
          name: data.user.name,
          email,
          password,
          role: data.user.role || role
        });

        setSuccessMsg(`Welcome back, ${data.user.name}!`);
        completeAuthentication(data.user, 300);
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
            onClick={() => {
              setRole('citizen');
              setError('');
            }}
          >
            <User size={15} /> Citizen Portal
          </button>
          <button
            type="button"
            className={`role-pill-btn ${role === 'admin' ? 'active-admin' : ''}`}
            onClick={() => {
              setRole('admin');
              setError('');
            }}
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

        {/* Saved Accounts Auto-Suggest Quick Switcher (One-Tap Direct Login) */}
        {!isRegister && savedAccounts.length > 0 && (
          <div className="saved-accounts-wrapper">
            <div className="saved-accounts-label">
              <Clock size={12} />
              <span>SAVED LOGINS (ONE-TAP DIRECT SIGN IN)</span>
            </div>
            <div className="saved-accounts-list">
              {savedAccounts.map((acc) => {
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
        <form onSubmit={handleSubmit} className="newgen-form">
          {isRegister && (
            <div className="newgen-input-group">
              <label>FULL NAME</label>
              <div className="input-with-icon">
                <input
                  type="text"
                  placeholder="e.g. Gunangka Das"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required={isRegister}
                />
              </div>
            </div>
          )}

          <div className="newgen-input-group">
            <label>EMAIL ADDRESS</label>
            <div className="input-with-icon">
              <input
                type="email"
                placeholder={role === 'citizen' ? 'yourname@gmail.com' : 'officer@city.gov.in'}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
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
                type={showPassword ? 'text' : 'password'}
                placeholder="••••••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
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
