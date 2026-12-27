import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { ClerkProvider } from '@clerk/react'
import App from './App'
import ClerkGate from './ClerkGate'
import './styles.css'

const publishableKey =
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY ??
  import.meta.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {publishableKey ? <ClerkProvider publishableKey={publishableKey}><ClerkGate /></ClerkProvider> : <App />}
  </StrictMode>,
)
