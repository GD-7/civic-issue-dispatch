import React, { useState, useEffect } from 'react';
import Header from './components/Header';
import Sidebar from './components/Sidebar';
import MapArea from './components/MapArea';
import Dashboard from './components/Dashboard';
import AuthModal from './components/AuthModal';
import { fetchIssues, submitIssue, updateIssueStatus, deleteIssue, getUser, clearSession } from './services/api';
import './App.css';

const ISSUES_CACHE_KEY = 'fixpoint_issues_cache_v1';

function readCachedIssues() {
  try {
    const raw = localStorage.getItem(ISSUES_CACHE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeCachedIssues(issues) {
  try {
    localStorage.setItem(ISSUES_CACHE_KEY, JSON.stringify(issues.slice(0, 200)));
  } catch {
    // Ignore storage quota warnings
  }
}

function App() {
  const [view, setView] = useState('report'); // 'report' or 'dashboard'
  const [reports, setReports] = useState(() => readCachedIssues());
  const [mapCenter, setMapCenter] = useState([26.1445, 91.7362]); // Default center (Guwahati campus center)
  const [selectedLocation, setSelectedLocation] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [loading, setLoading] = useState(() => readCachedIssues().length === 0);
  const [backendError, setBackendError] = useState('');
  const [pendingCivicPhoto, setPendingCivicPhoto] = useState(null);

  // Load current user from session on mount
  useEffect(() => {
    const user = getUser();
    if (user) {
      setCurrentUser(user);
    }
  }, []);

  // Fetch reports from MongoDB Atlas via Node backend (with instant local cache + quiet sync)
  const loadReports = async () => {
    try {
      setLoading(true);
      setBackendError('');
      const data = await fetchIssues();
      const nextList = Array.isArray(data) ? data : [];
      setReports(nextList);
      writeCachedIssues(nextList);
    } catch (err) {
      console.warn('Backend issues fetch warning:', err.message);
      setBackendError(err.message || 'Cannot connect to Fixpoint backend (http://localhost:5000).');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReports();
  }, []);

  // Handle adding new report to MongoDB Atlas
  const handleAddReport = async (newReport) => {
    const saved = await submitIssue(newReport);
    setPendingCivicPhoto(null);
    // Refresh issues list from backend
    await loadReports();
    // Center map on the newly submitted issue
    const coords = saved?.issue?.location?.coordinates;
    if (Array.isArray(coords) && coords.length === 2) {
      setMapCenter([coords[1], coords[0]]);
    } else if (newReport.lat && newReport.lng) {
      setMapCenter([newReport.lat, newReport.lng]);
    }
    return saved;
  };

  // Handle updating report status (Municipal Official / Admin only)
  const handleUpdateStatus = async (id, newStatus) => {
    try {
      if (!currentUser) {
        setIsAuthOpen(true);
        return;
      }
      if (currentUser.role !== 'admin') {
        alert('Only signed-in Municipal Officials can dispatch crews or mark issues as Done.');
        return;
      }
      await updateIssueStatus(id, newStatus);
      await loadReports();
    } catch (err) {
      alert(err.message || 'Error updating status');
    }
  };

  // Handle deleting a complaint (Owner or Admin)
  const handleDeleteReport = async (id) => {
    try {
      if (!currentUser) {
        setIsAuthOpen(true);
        return;
      }
      await deleteIssue(id);
      await loadReports();
    } catch (err) {
      alert(err.message || 'Error deleting complaint');
    }
  };

  // Map click handler (when user clicks anywhere on map)
  const handleMapClick = (coords) => {
    setSelectedLocation(coords);
    setMapCenter([coords.lat, coords.lng]);
  };

  // Handle logout
  const handleLogout = () => {
    clearSession();
    setCurrentUser(null);
  };

  // Handle login / register success
  const handleAuthSuccess = (user) => {
    setCurrentUser(user);
    if (user.role === 'admin') {
      setView('dashboard');
    }
  };

  return (
    <div className="app-container">
      <Header 
        currentView={view} 
        setView={setView} 
        currentUser={currentUser}
        onOpenAuth={() => setIsAuthOpen(true)}
        onLogout={handleLogout}
      />

      {backendError && (
        <div className="backend-offline-banner">
          <span>
            ⚠️ <strong>Unable to load saved reports:</strong> {backendError} (Your data in MongoDB is safe — ensure <code>node server.js</code> is running in <code>backend/</code>.)
          </span>
          <button type="button" className="backend-retry-btn" onClick={loadReports} disabled={loading}>
            {loading ? 'Connecting...' : 'Retry'}
          </button>
        </div>
      )}
      
      <main className="main-content">
        {view === 'report' ? (
          <>
            <div className="sidebar-wrapper">
              <Sidebar 
                onAddReport={handleAddReport}
                reports={reports}
                onFocusLocation={(coords) => setMapCenter([coords.lat, coords.lng])}
                currentUser={currentUser}
                onOpenAuth={() => setIsAuthOpen(true)}
                clickedLocation={selectedLocation}
                setClickedLocation={setSelectedLocation}
                onPendingPhotoChange={setPendingCivicPhoto}
              />
            </div>
            <div className="map-wrapper">
              <MapArea 
                reports={reports} 
                center={mapCenter} 
                onMapClick={handleMapClick}
                selectedLocation={selectedLocation}
                onUpdateStatus={handleUpdateStatus}
                onDeleteReport={handleDeleteReport}
                currentUser={currentUser}
                pendingCivicPhoto={pendingCivicPhoto}
                onDismissPendingPhoto={() => setPendingCivicPhoto(null)}
              />
            </div>
          </>
        ) : (
          <Dashboard 
            reports={reports} 
            onUpdateStatus={handleUpdateStatus}
            onDeleteReport={handleDeleteReport}
            currentUser={currentUser}
            onOpenAuth={() => setIsAuthOpen(true)}
          />
        )}
      </main>

      <AuthModal 
        isOpen={isAuthOpen} 
        onClose={() => setIsAuthOpen(false)}
        onAuthSuccess={handleAuthSuccess}
      />
    </div>
  );
}

export default App;
