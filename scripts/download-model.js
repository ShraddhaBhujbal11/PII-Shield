// One-time download of the NER model into ./models. After this, the app runs fully offline.
process.env.ALLOW_REMOTE_MODELS = 'true';
const { warmUp } = await import('../scrubber.js');
await warmUp();
console.log('Model cached in ./models. Normal runs now make no network requests.');
