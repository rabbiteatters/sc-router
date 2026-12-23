import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './ReputationApp.css'
import { ReputationApp } from './ReputationApp'
import { applyTextZoom, loadTextZoom } from './lib/textZoom'

applyTextZoom(loadTextZoom())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ReputationApp />
  </StrictMode>,
)
