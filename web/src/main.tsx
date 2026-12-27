import { createRoot } from 'react-dom/client';
import { Chat } from './chat.tsx';
import { Console } from './console.tsx';
import './style.css';
const m = location.pathname.match(/^\/chat\/([\w-]+)\/([\w-]+)/);
createRoot(document.getElementById('root')!).render(m ? <Chat id={m[1]} token={m[2]} /> : <Console />);
