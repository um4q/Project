import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Preview } from './game/dev/Preview';
import './app.css';

const params = new URLSearchParams(location.search);
const preview = params.get('preview');

createRoot(document.getElementById('root')!).render(<StrictMode>{preview ? <Preview id={preview} /> : <App />}</StrictMode>);
