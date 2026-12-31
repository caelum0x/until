import { createRoot } from 'react-dom/client';
import '../brand/fonts/fonts.css';
import './brand/tokens.css';
import './brand/letter.css';
import './brand/office.css';
import './brand/clerks.css';
import './brand/public.css';
import { App } from './App.tsx';

createRoot(document.getElementById('root')!).render(<App />);
