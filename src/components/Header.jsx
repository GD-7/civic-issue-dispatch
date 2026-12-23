import React from 'react';
import { User, Shield, LogOut, LogIn } from 'lucide-react';

export default function Header({ currentView, setView, currentUser, onOpenAuth, onLogout }) {
  return (
    <header className="app-header">
      <div className="header-logo">
        <div className="logo-circle">FP</div>
        <div className="logo-text">
          <h1>FIXPOINT</h1>
          <p>Crowdsourced Civic Issue Dispatch</p>
        </div>
      </div>

      <nav className="header-nav">
        <button 
          className={currentView === 'report' ? 'active' : ''} 
          onClick={() => setView('report')}
        >
          REPORT ISSUE
        </button>
        <button 
          className={currentView === 'dashboard' ? 'active' : ''} 
          onClick={() => setView('dashboard')}
        >
          DISPATCH DASHBOARD
        </button>
      </nav>

      <div className="header-auth-section">
        {currentUser ? (
          <div className="user-profile-badge">
            <div className={`role-icon-box ${currentUser.role}`}>
              {currentUser.role === 'admin' ? <Shield size={14} /> : <User size={14} />}
            </div>
            <div className="user-info-text">
              <span className="user-name">{currentUser.name}</span>
              <span className="user-role-tag">{currentUser.role === 'admin' ? 'Official' : 'Citizen'}</span>
            </div>
            <button className="logout-btn" onClick={onLogout} title="Log Out">
              <LogOut size={16} />
            </button>
          </div>
        ) : (
          <button className="signin-trigger-btn" onClick={onOpenAuth}>
            <LogIn size={16} /> SIGN IN / REGISTER
          </button>
        )}
      </div>
    </header>
  );
}
