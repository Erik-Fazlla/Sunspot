import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/commissioner/wght.css'
import './index.css'
import App from './App.tsx'
import { stopPageZoom } from './lib/webZoom'

stopPageZoom()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
