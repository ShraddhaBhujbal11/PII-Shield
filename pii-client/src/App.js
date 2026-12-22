import React, { useState } from 'react';
import './App.css';
import Header from './components/Header';
import Scrubber from './components/Scrubber';
import ResultCard from './components/ResultCard';
import FileScrubber from './components/FileScrubber';
import Dashboard from './components/Dashboard';

function App() {
  const [tab, setTab] = useState('text');
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);

  return (
    <div className="app-wrapper">
      <Header />
      <div className="tab-container">
        {[['text', 'Text'], ['file', 'Files'], ['logs', 'Audit']].map(([id, label]) => (
          <button key={id} className={`tab-btn ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'text' && (
        <>
          <Scrubber onResult={setResult} setLoading={setLoading} />
          {loading && (
            <div className="loader-container">
              <div className="spinner" />
              Scanning locally...
            </div>
          )}
          <ResultCard result={result} />
        </>
      )}
      {tab === 'file' && <FileScrubber />}
      {tab === 'logs' && <Dashboard />}
    </div>
  );
}

export default App;
