import { SignIn, useAuth, useClerk, useUser } from '@clerk/react'
import App from './App'

export default function ClerkGate() {
  const { isLoaded, isSignedIn, user } = useUser()
  const { getToken } = useAuth()
  const { signOut } = useClerk()

  if (!isLoaded) {
    return <div className="auth-loading"><span className="loading-mark">M</span><Loader /></div>
  }
  if (!isSignedIn || !user) {
    return <div className="sign-in-page"><div className="sign-in-brand"><span className="loading-mark">V</span><span>Voxora</span></div><SignIn /></div>
  }

  const metadataRole = user.publicMetadata.role
  const role = typeof metadataRole === 'string' ? metadataRole : 'staff'
  return <App
    authenticated
    role={role}
    userName={user.fullName || user.firstName || 'College staff'}
    userEmail={user.primaryEmailAddress?.emailAddress}
    getToken={getToken}
    onSignOut={() => { void signOut() }}
  />
}

function Loader() {
  return <div className="auth-loading-copy">Loading your secure workspace…</div>
}
