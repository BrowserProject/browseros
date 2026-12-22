import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter/index.css'
import './style.css'
import './apps.css'
import { Boot, Guard } from './app.tsx'
// Otherwise check.js has said why BrowserOS does not run here
if (!('tooOld' in window))
  createRoot(document.getElementById('root')!).render(
    <Guard>
      <Boot />
    </Guard>,
  )
