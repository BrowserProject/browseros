import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter/index.css'
import './style.css'
import './apps.css'
import { Boot } from './app.tsx'
createRoot(document.getElementById('root')!).render(<Boot />)
