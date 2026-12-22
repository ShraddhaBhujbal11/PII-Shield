import React, { useState } from 'react';
import axios from 'axios';

const API = 'http://localhost:3000';

const Scrubber = ({ onResult, setLoading }) => {
    const [text, setText] = useState('');

    const handleProcess = async () => {
        if (!text.trim()) return;
        setLoading(true);
        try {
            const { data } = await axios.post(`${API}/api/scrub`, { text });
            onResult(data); // { scrubbedText, sessionId, entities, metrics }
        } catch (err) {
            alert('Backend unreachable or model not installed. Is the Node server running?');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="input-card">
            <textarea
                className="main-input"
                placeholder="Paste sensitive logs or messages here..."
                value={text}
                onChange={(e) => setText(e.target.value)}
            />
            <button className="process-btn" onClick={handleProcess}>
                Scan & Redact
            </button>
        </div>
    );
};

export default Scrubber;
