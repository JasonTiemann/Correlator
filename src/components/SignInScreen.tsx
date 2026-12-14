import { useApp } from '../state/app'

export function SignInScreen() {
  const { signIn, error, clearError } = useApp()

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

        <div className="signin-actions">
          <button className="btn primary big" onClick={() => void signIn()}>
            Sign in with Google
          </button>
        </div>

        <p className="fineprint">
          Correlator can only see the spreadsheet it creates (<code>Correlator Data</code>), never
          your other Drive files. You can open, edit or delete that sheet at any time.
        </p>
      </div>
    </div>
  )
}
