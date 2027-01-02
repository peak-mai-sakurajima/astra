import { useEffect, useRef, useState } from 'react'
import { useGlideCursorStore } from '../../stores/glideCursorStore'
import {
  GLIDE_COLOR_SWATCHES,
  GLIDE_FEELS,
  GLIDE_MATERIALS,
  GLIDE_TONE_MODES,
  hexToNumber,
  materialIndex,
  normalizeHexColor,
  type GlideMaterial,
  type GlidePrefs
} from '../../../shared/glide/types'
import {
  GlideEngine,
  SHAPE_ARROW,
  SHAPE_HAND,
  SHAPE_LOADER,
  SHAPE_RESIZE_WE,
  SHAPE_TEXT,
  SHAPE_ZOOM_IN
} from '../../../shared/glide/engine'
import { CURSOR_BASE, GlideArtist } from '../../../shared/glide/shapes'

function GlideMaterialSwatch({
  material,
  customColor,
  shadow
}: {
  material: GlideMaterial
  customColor: string
  shadow: boolean
}) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  const artistRef = useRef<GlideArtist | null>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = Math.max(1, window.devicePixelRatio || 1)
    const width = 44
    const height = 44
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)

    if (!artistRef.current) artistRef.current = new GlideArtist()
    const g = new GlideEngine(12, 8)
    g.wear(SHAPE_ARROW)
    g.tone.x = 1
    artistRef.current.drawCursor(ctx, g, [12, 8], {
      material: materialIndex(material),
      tint: hexToNumber(customColor),
      scale: (1 / CURSOR_BASE) * 1.0,
      time: 1.2,
      shadow
    })
  }, [material, customColor, shadow])

  return <canvas ref={ref} className="glide-material-swatch-canvas" aria-hidden="true" />
}

function GlidePreviewCanvas({
  prefs
}: {
  prefs: GlidePrefs
}) {
  const ref = useRef<HTMLCanvasElement | null>(null)
  const artistRef = useRef<GlideArtist | null>(null)
  const [measuredWidth, setMeasuredWidth] = useState(640)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const updateWidth = () => {
      const next = Math.round(canvas.getBoundingClientRect().width)
      if (next > 0) setMeasuredWidth(next)
    }
    updateWidth()
    if (typeof ResizeObserver !== 'function') {
      window.addEventListener('resize', updateWidth)
      return () => window.removeEventListener('resize', updateWidth)
    }
    const observer = new ResizeObserver(updateWidth)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = Math.max(1, window.devicePixelRatio || 1)
    const width = Math.max(320, measuredWidth)
    const height = 96
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)

    if (!artistRef.current) artistRef.current = new GlideArtist()
    const artist = artistRef.current
    const matIdx = materialIndex(prefs.material)
    const tint = hexToNumber(prefs.customColor)
    const opacity = Math.max(0.4, Math.min(1, prefs.opacityPercent / 100))
    const sizePreview = Math.max(0.75, Math.min(1.45, prefs.sizePercent / 100))
    const darkTone = prefs.toneMode === 'light' ? 0 : 1
    const lightTone = prefs.toneMode === 'dark' ? 1 : 0

    const samples: Array<[number, number, number, number]> = [
      [SHAPE_ARROW, width * 0.08, 30, darkTone],
      [SHAPE_HAND, width * 0.17, 29, darkTone],
      [SHAPE_TEXT, width * 0.25, 48, darkTone],
      [SHAPE_RESIZE_WE, width * 0.34, 48, darkTone],
      [SHAPE_LOADER, width * 0.415, 34, darkTone],
      [SHAPE_ARROW, width * 0.60, 30, lightTone],
      [SHAPE_HAND, width * 0.69, 29, lightTone],
      [SHAPE_TEXT, width * 0.77, 48, lightTone],
      [SHAPE_RESIZE_WE, width * 0.85, 48, lightTone],
      [SHAPE_ZOOM_IN, width * 0.93, 46, lightTone]
    ]

    ctx.save()
    ctx.globalAlpha = opacity
    for (const [shape, x, y, tone] of samples) {
      const g = new GlideEngine(x, y)
      g.wear(shape)
      g.tone.x = tone
      artist.drawCursor(ctx, g, [x, y], {
        material: matIdx,
        tint,
        scale: (1 / CURSOR_BASE) * sizePreview * 1.02,
        time: 1.2,
        shadow: prefs.shadow
      })
    }
    ctx.restore()
  }, [prefs.material, prefs.customColor, prefs.shadow, prefs.toneMode, prefs.opacityPercent, prefs.sizePercent, measuredWidth])

  return (
    <div className="glide-settings-preview-row" aria-label="Glide cursor material preview">
      <canvas ref={ref} className="glide-settings-preview-canvas" />
      <span className="glide-preview-caption">Dark surface &amp; light surface preview</span>
    </div>
  )
}

interface ToggleOption {
  key: keyof GlidePrefs
  label: string
  hint: string
}

const MOTION_TOGGLES: readonly ToggleOption[] = [
  { key: 'instant', label: 'No delay (instant)', hint: 'Follow the mouse exactly while keeping shape morphing springy.' },
  { key: 'stretch', label: 'Liquid stretch', hint: 'Stretch and lean slightly with fast pointer movement.' },
  { key: 'realDot', label: 'Real mouse position dot', hint: 'Show a crisp dot at the true pointer while the cursor glides.' },
  { key: 'shakeToFind', label: 'Shake to find', hint: 'Grow the cursor briefly when shaken back and forth.' },
  { key: 'breathe', label: 'Breathe at rest', hint: 'Gentle pulse after resting for 2 seconds.' }
]

const EFFECT_TOGGLES: readonly ToggleOption[] = [
  { key: 'shadow', label: 'Drop shadow', hint: 'Soft feathered shadow underneath the cursor.' },
  { key: 'clicks', label: 'Click effects', hint: 'Expanding ring pulse on mouse click.' },
  { key: 'tail', label: 'Drag trail ribbon', hint: 'Smooth liquid ribbon while dragging.' },
  { key: 'scrollBead', label: 'Scroll bead', hint: 'Elastic tug and bead feedback when scrolling.' },
  { key: 'drops', label: 'Falling drops', hint: 'Tiny droplets shed during fast sweeps.' }
]

const BADGE_TOGGLES: readonly ToggleOption[] = [
  { key: 'typingBadge', label: 'Typing badge', hint: 'Show pill next to cursor while typing.' },
  { key: 'capsBadge', label: 'Caps Lock badge', hint: 'Warn when Caps Lock is toggled on.' },
  { key: 'copiedBadge', label: 'Copied badge', hint: 'Brief confirmation after copy or cut.' }
]

function ToggleGroup({
  title,
  items,
  prefs,
  updatePrefs
}: {
  title: string
  items: readonly ToggleOption[]
  prefs: GlidePrefs
  updatePrefs: (patch: Partial<GlidePrefs>) => void
}) {
  return (
    <div className="settings-card">
      <div className="settings-card-label">{title}</div>
      <div className="glide-toggle-list">
        {items.map(({ key, label, hint }) => {
          const active = Boolean(prefs[key])
          return (
            <div key={key} className="glide-option-row">
              <div className="glide-option-copy">
                <span className="settings-field-label">{label}</span>
                <span className="glide-option-hint">{hint}</span>
              </div>
              <button
                type="button"
                className={`settings-toggle ${active ? 'active' : ''}`}
                role="switch"
                aria-checked={active}
                aria-label={label}
                onClick={() => updatePrefs({ [key]: !active })}
              >
                {active ? 'On' : 'Off'}
              </button>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default function GlideCursorSettings({ hideHeader = false }: { hideHeader?: boolean } = {}) {
  const prefs = useGlideCursorStore((s) => s.prefs)
  const updatePrefs = useGlideCursorStore((s) => s.updatePrefs)
  const resetPrefs = useGlideCursorStore((s) => s.resetPrefs)
  const [hexDraft, setHexDraft] = useState(prefs.customColor)

  useEffect(() => {
    setHexDraft(prefs.customColor)
  }, [prefs.customColor])

  const commitHex = (raw: string): void => {
    setHexDraft(raw)
    if (/^#?[0-9a-f]{6}$/i.test(raw.trim())) {
      updatePrefs({ customColor: normalizeHexColor(raw), material: 'custom' })
    }
  }

  const content = (
    <div className="settings-cards">
      <div className="settings-card">
        <div className="settings-card-label">Glide Liquid Cursor</div>
        <p className="settings-note">
          Ported from Glide 1.3.3 with smoothed distance-field bevel reflections for Metal and Glass.
          Replaces the pointer inside Astra while automatically handing back the OS pointer over window
          drag regions.
        </p>

        <div className="settings-grid">
          <div className="settings-field settings-field-inline">
            <span className="settings-field-label">Enable Glide Cursor</span>
            <button
              type="button"
              className={`settings-toggle ${prefs.enabled ? 'active' : ''}`}
              role="switch"
              aria-checked={prefs.enabled}
              onClick={() => updatePrefs({ enabled: !prefs.enabled })}
            >
              {prefs.enabled ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          <GlidePreviewCanvas prefs={prefs} />

          <div className="settings-field">
            <span className="settings-field-label">Material</span>
            <div className="glide-material-grid" role="radiogroup" aria-label="Glide cursor material">
              {GLIDE_MATERIALS.map((mat) => (
                <button
                  key={mat.id}
                  type="button"
                  role="radio"
                  aria-checked={prefs.material === mat.id}
                  className={`glide-material-btn glide-material-card ${prefs.material === mat.id ? 'active' : ''}`}
                  onClick={() => updatePrefs({ material: mat.id })}
                >
                  <GlideMaterialSwatch
                    material={mat.id}
                    customColor={prefs.customColor}
                    shadow={prefs.shadow}
                  />
                  <span>{mat.label}</span>
                </button>
              ))}
            </div>
          </div>

          {prefs.material === 'custom' && (
            <div className="settings-field">
              <span className="settings-field-label">Custom Clay Color</span>
              <div className="glide-color-controls">
                <div className="glide-color-row">
                  <input
                    type="color"
                    className="settings-color"
                    value={prefs.customColor}
                    aria-label="Custom cursor color picker"
                    onChange={(e) => commitHex(e.target.value)}
                  />
                  <input
                    type="text"
                    className="settings-select settings-accent-hex-input"
                    value={hexDraft}
                    aria-label="Custom cursor hex color"
                    onChange={(e) => commitHex(e.target.value)}
                    onBlur={() => setHexDraft(prefs.customColor)}
                  />
                </div>
                <div className="glide-swatch-row" role="group" aria-label="Preset cursor colors">
                  {GLIDE_COLOR_SWATCHES.map((swatch) => (
                    <button
                      key={swatch.hex}
                      type="button"
                      className={`glide-color-swatch ${prefs.customColor.toLowerCase() === swatch.hex ? 'active' : ''}`}
                      style={{ backgroundColor: swatch.hex }}
                      title={swatch.label}
                      aria-label={swatch.label}
                      onClick={() => commitHex(swatch.hex)}
                    />
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="settings-field settings-field-inline">
            <span className="settings-field-label">Surface Shading</span>
            <div className="glide-feel-row" role="radiogroup" aria-label="Cursor surface shading">
              {GLIDE_TONE_MODES.map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  role="radio"
                  aria-checked={prefs.toneMode === mode.id}
                  className={`glide-feel-btn ${prefs.toneMode === mode.id ? 'active' : ''}`}
                  onClick={() => updatePrefs({ toneMode: mode.id })}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          </div>

          <div className="settings-field settings-field-inline">
            <span className="settings-field-label">Size</span>
            <div className="glide-slider-wrap">
              <input
                type="range"
                min="50"
                max="300"
                step="5"
                value={prefs.sizePercent}
                aria-label="Glide cursor size"
                onChange={(e) => updatePrefs({ sizePercent: Number(e.target.value) })}
              />
              <span className="glide-slider-value">{prefs.sizePercent}%</span>
            </div>
          </div>

          <div className="settings-field settings-field-inline">
            <span className="settings-field-label">Opacity</span>
            <div className="glide-slider-wrap">
              <input
                type="range"
                min="40"
                max="100"
                step="5"
                value={prefs.opacityPercent}
                aria-label="Glide cursor opacity"
                onChange={(e) => updatePrefs({ opacityPercent: Number(e.target.value) })}
              />
              <span className="glide-slider-value">{prefs.opacityPercent}%</span>
            </div>
          </div>
        </div>
      </div>

      <div className="settings-card">
        <div className="settings-card-label">Motion &amp; Feel</div>
        <div className="settings-grid">
          <div className="settings-field settings-field-inline">
            <span className="settings-field-label">Feel</span>
            <div className="glide-feel-row" role="radiogroup" aria-label="Glide cursor feel">
              {GLIDE_FEELS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={prefs.feel === item.id}
                  className={`glide-feel-btn ${prefs.feel === item.id ? 'active' : ''}`}
                  onClick={() => updatePrefs({ feel: item.id })}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="settings-field settings-field-inline">
            <span className="settings-field-label">Glide Amount</span>
            <div className="glide-slider-wrap">
              <input
                type="range"
                min="0"
                max="200"
                step="5"
                value={prefs.strengthPercent}
                aria-label="Glide amount"
                onChange={(e) => updatePrefs({ strengthPercent: Number(e.target.value) })}
              />
              <span className="glide-slider-value">{prefs.strengthPercent}%</span>
            </div>
          </div>
        </div>

        <div className="glide-toggle-list" style={{ marginTop: '12px' }}>
          {MOTION_TOGGLES.map(({ key, label, hint }) => {
            const active = Boolean(prefs[key])
            return (
              <div key={key} className="glide-option-row">
                <div className="glide-option-copy">
                  <span className="settings-field-label">{label}</span>
                  <span className="glide-option-hint">{hint}</span>
                </div>
                <button
                  type="button"
                  className={`settings-toggle ${active ? 'active' : ''}`}
                  role="switch"
                  aria-checked={active}
                  aria-label={label}
                  onClick={() => updatePrefs({ [key]: !active })}
                >
                  {active ? 'On' : 'Off'}
                </button>
              </div>
            )
          })}
        </div>
      </div>

      <ToggleGroup title="Effects" items={EFFECT_TOGGLES} prefs={prefs} updatePrefs={updatePrefs} />
      <ToggleGroup title="Badges" items={BADGE_TOGGLES} prefs={prefs} updatePrefs={updatePrefs} />

      <div className="settings-card">
        <div className="settings-field settings-field-inline">
          <div className="glide-option-copy">
            <span className="settings-field-label">Reset cursor options</span>
            <span className="glide-option-hint">Restore Glide defaults for material, motion, effects, and badges.</span>
          </div>
          <button type="button" className="settings-btn" onClick={resetPrefs}>
            Reset to Defaults
          </button>
        </div>
      </div>
    </div>
  )

  if (hideHeader) return content

  return (
    <section className="settings-section settings-section-panel" aria-label="Cursor">
      <div className="settings-section-head">
        <h3>Cursor</h3>
        <p className="settings-section-description">
          Customize Glide&apos;s liquid cursor material, size, spring motion, effects, and status badges inside Astra.
        </p>
      </div>
      {content}
    </section>
  )
}
