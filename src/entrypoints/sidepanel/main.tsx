import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { realChrome } from '../../chrome/real-chrome';
import { Panel } from '../../panel/Panel';
import '../../panel/panel.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Panel chrome={realChrome} />
  </StrictMode>,
);
