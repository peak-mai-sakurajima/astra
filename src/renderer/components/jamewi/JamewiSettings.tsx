import { useEffect, useState } from 'react'
import type { JamewiPrefs, JamewiRuntimeState } from '../../../types/jamewi'

export default function JamewiSettings() {
  const [state, setState] = useState<JamewiRuntimeState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void window.electronAPI.jamewi.getState()
      .then((next) => { if (active) setState(next) })
      .catch(() => { if (active) setError('Could not load JAMeWi settings.') })
    const unsubscribe = window.electronAPI.jamewi.onState(setState)
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  const update = async (patch: Partial<JamewiPrefs>) => {
    setBusy(true)
    setError('')
    try {
      const next = await window.electronAPI.jamewi.setPrefs(patch)
      setState(next)
    } catch {
      setError('Could not save JAMeWi settings. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const toggle = (key: 'enabled' | 'showLyrics' | 'alwaysOnTop' | 'demoMode', label: string) => (
    <div className="settings-field settings-field-inline">
      <span className="settings-field-label">{label}</span>
      <button
        type="button"
        className={`settings-toggle ${state?.prefs[key] ? 'active' : ''}`}
        role="switch"
        aria-checked={state?.prefs[key] ?? false}
        aria-label={label}
        disabled={busy || !state}
        onClick={() => void update({ [key]: !state?.prefs[key] })}
      >
        {state?.prefs[key] ? 'Enabled' : 'Disabled'}
      </button>
    </div>
  )

  return (
    <div className="settings-card">
      <div className="settings-card-label">JAMeWi Dynamic Island</div>
      <p className="settings-note">
        Floating top-edge media pill ported from JAMeWi 1.2.1 with breathing karaoke lyrics,
        3-verse scrolling reel, 3-dot interlude countdown, and top-lip minimize. Works on Windows, Linux, and macOS.
      </p>
      <div className="settings-grid">
        {toggle('enabled', 'Enable Dynamic Island')}
        {state?.prefs.enabled && (
          <>
            {toggle('showLyrics', 'Show live lyrics in pill & reel')}
            {toggle('alwaysOnTop', 'Always on top')}
            {toggle('demoMode', 'Offline demo preview (silent karaoke sample)')}
            <div className="settings-field settings-field-inline">
              <span className="settings-field-label">
                Glass opacity ({Math.round((state.prefs.opacity ?? 0.88) * 100)}%)
              </span>
              <input
                type="range"
                min="0.45"
                max="1"
                step="0.01"
                value={state.prefs.opacity ?? 0.88}
                disabled={busy}
                onChange={(e) => void update({ opacity: Number(e.target.value) })}
                aria-label="JAMeWi glass opacity"
              />
            </div>
            <div className="settings-field settings-field-inline">
              <span className="settings-field-label">Top-edge lip state</span>
              <button
                type="button"
                className="settings-btn"
                onClick={() => window.electronAPI.jamewi.setMinimized(!state.minimized)}
              >
                {state.minimized ? 'Restore Pill' : 'Minimize to Lip'}
              </button>
            </div>
          </>
        )}
      </div>
      {(error || state?.error) && (
        <p className="settings-note settings-note-error" role="status">
          {error || state?.error}
        </p>
      )}
    </div>
  )
}
