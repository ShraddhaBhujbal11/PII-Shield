import React, { useEffect, useState } from 'react';
import axios from 'axios';

const API = 'http://localhost:3000';

const ResultCard = ({ result }) => {
    const [restored, setRestored] = useState(null);
    const [error, setError] = useState('');

    useEffect(() => { setRestored(null); setError(''); }, [result]);

    if (!result) return null;
    const { scrubbedText, sessionId, entities = {}, metrics } = result;

    // Re-hydrate: swap tokens back to the original values using the local vault.
    const handleRestore = async () => {
        try {
            const { data } = await axios.post(`${API}/api/rehydrate`, { sessionId, text: scrubbedText });
            setRestored(data.restoredText);
            setError('');
        } catch {
            setError('Session expired. Scan the text again to restore it.');
        }
    };

    return (
        <div className="result-container">
            <div className="result-badge">SECURE OUTPUT</div>
            <pre className="result-text">{restored ?? scrubbedText}</pre>

            <div className="entity-row">
                {Object.entries(entities).map(([type, n]) => (
                    <span key={type} className="entity-chip">{type} x{n}</span>
                ))}
                {metrics && <span className="entity-chip latency">{Math.round(metrics.totalMs)} ms</span>}
            </div>

            <button className="copy-btn" onClick={() => navigator.clipboard.writeText(restored ?? scrubbedText)}>
                Copy to Clipboard
            </button>{' '}
            {restored === null ? (
                <button className="copy-btn" onClick={handleRestore}>Restore Original</button>
            ) : (
                <button className="copy-btn" onClick={() => setRestored(null)}>Show Redacted</button>
            )}
            {error && <p className="error-text">{error}</p>}
        </div>
    );
};

export default ResultCard;
