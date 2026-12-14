import { useState } from 'react'
import { getClientId, setClientId } from '../lib/google/auth'
import { useApp } from '../state/app'

export function SignInScreen() {
  const { signIn, error, clearError } = useApp()
  const [clientId, setClientIdState] = useState(getClientId())
  const [editing, setEditing] = useState(!getClientId())
  const origin = window.location.origin

  const save = () => {
    setClientId(clientId)
    setEditing(!clientId.trim())
  }

  return (
    <div className="center-screen">
      <div className="card signin">
        <h1 className="brand large">Correlator</h1>
        <p className="lead">
          Track anything — habits, moods, workouts, measurements. Your data lives in a Google Sheet
          in <em>your</em> Drive. Nothing is stored on our side.
        </p>

        {error && (
          <div className="banner error" role="alert">
            <span>{error}</span>
            <button className="btn small ghost" onClick={clearError}>
              Dismiss
            </button>
          </div>
        )}

        {editing ? (
          <div className="setup">
            <h2>One-time setup</h2>
            <p className="muted">
              This app runs entirely in your browser, so it needs a Google OAuth client ID.
            </p>
            <ol className="steps">
              <li>
                In the{' '}
                <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer">
                  Google Cloud Console
                </a>
                , create a project and enable the <strong>Google Sheets API</strong>,{' '}
                <strong>Google Drive API</strong> and <strong>Google Health API</strong>.
              </li>
              <li>
                Create an <strong>OAuth client ID</strong> of type <strong>Web application</strong>.
              </li>
              <li>
                Add <code>{origin}</code> under <strong>Authorized JavaScript origins</strong>.
              </li>
              <li>
                On the consent screen, add yourself as a <strong>test user</strong>, and add the
                scopes <code>drive.file</code> and the Google Health read scopes.
              </li>
              <li>Paste the client ID below.</li>
            </ol>
            <label className="field">
              <span>OAuth client ID</span>
              <input
                value={clientId}
                onChange={(e) => setClientIdState(e.target.value)}
                placeholder="1234567890-abc.apps.googleusercontent.com"
                spellCheck={false}
                autoComplete="off"
              />
            </label>
            <button className="btn primary" onClick={save} disabled={!clientId.trim()}>
              Save client ID
            </button>
          </div>
        ) : (
          <div className="signin-actions">
            <button className="btn primary big" onClick={() => void signIn()}>
              Sign in with Google
            </button>
            <button className="btn link" onClick={() => setEditing(true)}>
              Change OAuth client ID
            </button>
          </div>
        )}

        <p className="fineprint">
          Correlator can only see the spreadsheet it creates (<code>Correlator Data</code>), never
          your other Drive files. You can open, edit or delete that sheet at any time.
        </p>
      </div>
    </div>
  )
}
