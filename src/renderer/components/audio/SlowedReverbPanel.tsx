import { type FC } from 'react'
import { useSlowedReverbStore } from '../../stores/slowedReverbStore'

export const SlowedReverbPanel: FC = () => {
  const {
    settings,
    presets,
    activePresetId,
    isOpen,
    toggleEnabled,
    setSetting,
    applyPreset,
    resetToDefaults,
    setOpen,
  } = useSlowedReverbStore()

  if (!isOpen) return null

  return (
    <div
      className="slowed-reverb-modal-backdrop"
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.65)',
        backdropFilter: 'blur(6px)',
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpen(false)
      }}
    >
      <div
        className="slowed-reverb-card"
        style={{
          width: 480,
          maxHeight: '90vh',
          overflowY: 'auto',
          backgroundColor: '#0f172a',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          borderRadius: 16,
          boxShadow: '0 20px 40px rgba(0, 0, 0, 0.6), 0 0 30px rgba(168, 85, 247, 0.15)',
          padding: 24,
          color: '#f8fafc',
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                background: 'linear-gradient(135deg, #a855f7 0%, #ec4899 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 4px 12px rgba(168, 85, 247, 0.4)',
              }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2">
                <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
              </svg>
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: '1.1rem', letterSpacing: '-0.02em' }}>
                Slowed & Reverb
              </div>
              <div style={{ fontSize: '0.78rem', color: '#94a3b8' }}>
                Tape speed, stereo convolution reverb & spatial widener
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {/* Status indicator pill */}
            <span
              style={{
                fontSize: '0.72rem',
                fontWeight: 700,
                letterSpacing: '0.05em',
                padding: '2px 8px',
                borderRadius: 999,
                backgroundColor: settings.enabled ? 'rgba(168, 85, 247, 0.2)' : 'rgba(255, 255, 255, 0.08)',
                color: settings.enabled ? '#c084fc' : '#94a3b8',
                border: settings.enabled ? '1px solid rgba(168, 85, 247, 0.4)' : '1px solid rgba(255, 255, 255, 0.1)',
                textTransform: 'uppercase',
              }}
            >
              {settings.enabled ? 'Active' : 'Bypassed'}
            </span>

            {/* Toggle switch */}
            <button
              onClick={toggleEnabled}
              style={{
                width: 46,
                height: 24,
                borderRadius: 12,
                backgroundColor: settings.enabled ? '#a855f7' : 'rgba(255, 255, 255, 0.15)',
                border: 'none',
                cursor: 'pointer',
                position: 'relative',
                transition: 'background-color 0.2s ease',
              }}
              title={settings.enabled ? 'Disable effect' : 'Enable effect'}
            >
              <div
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 9,
                  backgroundColor: '#fff',
                  position: 'absolute',
                  top: 3,
                  left: settings.enabled ? 25 : 3,
                  transition: 'left 0.2s ease',
                  boxShadow: '0 2px 4px rgba(0,0,0,0.3)',
                }}
              />
            </button>

            {/* Close button */}
            <button
              onClick={() => setOpen(false)}
              style={{
                background: 'transparent',
                border: 'none',
                color: '#94a3b8',
                cursor: 'pointer',
                padding: 4,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
              title="Close"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>

        {/* Preset Pills */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {presets.map((preset) => {
            const isActive = activePresetId === preset.id
            return (
              <button
                key={preset.id}
                onClick={() => applyPreset(preset)}
                style={{
                  padding: '6px 14px',
                  borderRadius: 20,
                  fontSize: '0.8rem',
                  fontWeight: 600,
                  border: isActive ? '1px solid #c084fc' : '1px solid rgba(255, 255, 255, 0.1)',
                  backgroundColor: isActive ? 'rgba(168, 85, 247, 0.25)' : 'rgba(255, 255, 255, 0.04)',
                  color: isActive ? '#f3e8ff' : '#cbd5e1',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease',
                }}
              >
                {preset.name}
              </button>
            )
          })}
        </div>

        <div style={{ height: 1, backgroundColor: 'rgba(255, 255, 255, 0.08)' }} />

        {/* Sliders Container */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Speed slider */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: 4 }}>
              <span style={{ fontWeight: 600 }}>Playback Speed</span>
              <span style={{ color: '#a855f7', fontFamily: 'monospace', fontWeight: 700 }}>
                {settings.speed.toFixed(2)}x
              </span>
            </div>
            <input
              type="range"
              min="0.5"
              max="2.0"
              step="0.01"
              value={settings.speed}
              onChange={(e) => setSetting('speed', parseFloat(e.target.value))}
              style={{ width: '100%', accentColor: '#a855f7', cursor: 'pointer' }}
            />
          </div>

          {/* Reverb slider */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: 4 }}>
              <span style={{ fontWeight: 600 }}>Convolution Reverb</span>
              <span style={{ color: '#ec4899', fontFamily: 'monospace', fontWeight: 700 }}>
                {Math.round(settings.reverb)}%
              </span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              value={settings.reverb}
              onChange={(e) => setSetting('reverb', parseInt(e.target.value, 10))}
              style={{ width: '100%', accentColor: '#ec4899', cursor: 'pointer' }}
            />
          </div>

          {/* Echo slider */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: 4 }}>
              <span style={{ fontWeight: 600 }}>Echo Delay</span>
              <span style={{ color: '#38bdf8', fontFamily: 'monospace', fontWeight: 700 }}>
                {Math.round(settings.echo)}%
              </span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              value={settings.echo}
              onChange={(e) => setSetting('echo', parseInt(e.target.value, 10))}
              style={{ width: '100%', accentColor: '#38bdf8', cursor: 'pointer' }}
            />
          </div>

          {/* Stereo Width slider */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: 4 }}>
              <span style={{ fontWeight: 600 }}>Stereo Width</span>
              <span style={{ color: '#34d399', fontFamily: 'monospace', fontWeight: 700 }}>
                {Math.round(settings.width)}%
              </span>
            </div>
            <input
              type="range"
              min="0"
              max="200"
              step="1"
              value={settings.width}
              onChange={(e) => setSetting('width', parseInt(e.target.value, 10))}
              style={{ width: '100%', accentColor: '#34d399', cursor: 'pointer' }}
            />
          </div>

          {/* Saturation slider */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: 4 }}>
              <span style={{ fontWeight: 600 }}>Warmth / Saturation</span>
              <span style={{ color: '#fb923c', fontFamily: 'monospace', fontWeight: 700 }}>
                {Math.round(settings.saturation)}%
              </span>
            </div>
            <input
              type="range"
              min="0"
              max="100"
              step="1"
              value={settings.saturation}
              onChange={(e) => setSetting('saturation', parseInt(e.target.value, 10))}
              style={{ width: '100%', accentColor: '#fb923c', cursor: 'pointer' }}
            />
          </div>

          {/* 3-Band Tone EQ */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10, marginTop: 4 }}>
            <div>
              <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginBottom: 4 }}>Bass (Low)</div>
              <input
                type="range"
                min="-12"
                max="12"
                step="0.5"
                value={settings.eqLow}
                onChange={(e) => setSetting('eqLow', parseFloat(e.target.value))}
                style={{ width: '100%', accentColor: '#a855f7', cursor: 'pointer' }}
              />
              <div style={{ fontSize: '0.7rem', color: '#cbd5e1', textAlign: 'center', fontFamily: 'monospace' }}>
                {settings.eqLow > 0 ? `+${settings.eqLow}` : settings.eqLow} dB
              </div>
            </div>
            <div>
              <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginBottom: 4 }}>Mid</div>
              <input
                type="range"
                min="-12"
                max="12"
                step="0.5"
                value={settings.eqMid}
                onChange={(e) => setSetting('eqMid', parseFloat(e.target.value))}
                style={{ width: '100%', accentColor: '#a855f7', cursor: 'pointer' }}
              />
              <div style={{ fontSize: '0.7rem', color: '#cbd5e1', textAlign: 'center', fontFamily: 'monospace' }}>
                {settings.eqMid > 0 ? `+${settings.eqMid}` : settings.eqMid} dB
              </div>
            </div>
            <div>
              <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginBottom: 4 }}>Air (High)</div>
              <input
                type="range"
                min="-12"
                max="12"
                step="0.5"
                value={settings.eqHigh}
                onChange={(e) => setSetting('eqHigh', parseFloat(e.target.value))}
                style={{ width: '100%', accentColor: '#a855f7', cursor: 'pointer' }}
              />
              <div style={{ fontSize: '0.7rem', color: '#cbd5e1', textAlign: 'center', fontFamily: 'monospace' }}>
                {settings.eqHigh > 0 ? `+${settings.eqHigh}` : settings.eqHigh} dB
              </div>
            </div>
          </div>
        </div>

        <div style={{ height: 1, backgroundColor: 'rgba(255, 255, 255, 0.08)' }} />

        {/* Footer */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <button
            onClick={resetToDefaults}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#94a3b8',
              fontSize: '0.8rem',
              cursor: 'pointer',
              textDecoration: 'underline',
            }}
          >
            Reset to defaults
          </button>
          <button
            onClick={() => setOpen(false)}
            style={{
              padding: '6px 16px',
              borderRadius: 8,
              backgroundColor: '#a855f7',
              border: 'none',
              color: '#fff',
              fontSize: '0.85rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  )
}

export default SlowedReverbPanel
