import { memo, useCallback, type CSSProperties, type ReactElement } from 'react'
import { useLyricsDisplaySettingsStore } from '../../stores/lyricsDisplaySettingsStore'
import {
  LYRICS_ANIMATION_INTENSITY_MAX,
  LYRICS_ANIMATION_INTENSITY_MIN,
  LYRICS_ANIMATION_INTENSITY_STEP,
  LYRICS_ANIMATION_SPEED_MAX,
  LYRICS_ANIMATION_SPEED_MIN,
  LYRICS_ANIMATION_SPEED_STEP,
  LYRICS_ANIMATION_STYLES,
  getLyricsAnimationStyle,
  type LyricsAnimationStyleDefinition,
  type LyricsMotionMode
} from '../../utils/lyricsAnimation'

const ACCENT = '#d4a64a'

const MOTION_OPTIONS: ReadonlyArray<{ value: LyricsMotionMode; label: string; hint: string }> = [
  { value: 'auto', label: 'Auto', hint: 'Follow the system reduced motion setting' },
  { value: 'reduced', label: 'Reduced', hint: 'No scaling, wobble, blur or thread effects' },
  { value: 'static', label: 'Static', hint: 'Instant line changes with no animation' }
]

interface PreviewLineProps {
  text: string
  opacity: number
  scale: number
  blur: number
  glow: number
  active: boolean
}

function PreviewLine({ text, opacity, scale, blur, glow, active }: PreviewLineProps): ReactElement {
  const style: CSSProperties = {
    opacity,
    transform: `scale(${scale})`,
    transformOrigin: 'left center',
    filter: blur > 0 ? `blur(${blur}px)` : undefined,
    textShadow: active && glow > 0 ? `0 0 ${Math.round(glow * 10)}px rgba(255,255,255,${0.35 + glow * 0.4})` : undefined,
    fontWeight: 700,
    fontSize: 9,
    lineHeight: 1.25,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'clip',
    color: '#fff'
  }
  return <div style={style}>{text}</div>
}

const StylePreview = memo(function StylePreview({
  definition,
  intensity
}: {
  definition: LyricsAnimationStyleDefinition
  intensity: number
}): ReactElement {
  const k = definition.supportsIntensity ? intensity : 1
  const inactiveOpacity = Math.max(0.3, Math.min(0.8, definition.previewInactiveOpacity + (1 - k) * 0.18))
  const activeScale = 1 + (definition.previewActiveScale - 1) * k
  const blur = definition.previewInactiveBlur * k
  return (
    <div
      aria-hidden="true"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        padding: '6px 8px',
        borderRadius: 8,
        background: 'rgba(255,255,255,0.04)',
        minHeight: 48,
        justifyContent: 'center',
        overflow: 'hidden'
      }}
    >
      <PreviewLine text="Previous line" opacity={inactiveOpacity} scale={0.96} blur={blur} glow={0} active={false} />
      <PreviewLine text="Active lyric line" opacity={1} scale={activeScale} blur={0} glow={definition.previewGlow * k} active />
      <PreviewLine text="Upcoming line" opacity={inactiveOpacity} scale={0.96} blur={blur} glow={0} active={false} />
    </div>
  )
})

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  format,
  disabled,
  onChange
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  format: (value: number) => string
  disabled?: boolean
  onChange: (value: number) => void
}): ReactElement {
  return (
    <label
      style={{
        display: 'grid',
        gridTemplateColumns: '64px 1fr 40px',
        alignItems: 'center',
        gap: 8,
        fontSize: 12,
        opacity: disabled ? 0.4 : 1
      }}
    >
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
        style={{ accentColor: ACCENT, width: '100%' }}
      />
      <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: 'rgba(255,255,255,0.7)' }}>
        {format(value)}
      </span>
    </label>
  )
}

function LyricsAnimationPickerInner(): ReactElement {
  const animationStyle = useLyricsDisplaySettingsStore((state) => state.settings.animationStyle)
  const animationSpeed = useLyricsDisplaySettingsStore((state) => state.settings.animationSpeed)
  const animationIntensity = useLyricsDisplaySettingsStore((state) => state.settings.animationIntensity)
  const motionMode = useLyricsDisplaySettingsStore((state) => state.settings.motionMode)
  const setAnimationStyle = useLyricsDisplaySettingsStore((state) => state.setAnimationStyle)
  const setAnimationSpeed = useLyricsDisplaySettingsStore((state) => state.setAnimationSpeed)
  const setAnimationIntensity = useLyricsDisplaySettingsStore((state) => state.setAnimationIntensity)
  const setMotionMode = useLyricsDisplaySettingsStore((state) => state.setMotionMode)
  const active = getLyricsAnimationStyle(animationStyle)
  const controlsLocked = motionMode === 'static'

  const handleStyleKey = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft' && event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown'
    const index = LYRICS_ANIMATION_STYLES.findIndex((entry) => entry.id === animationStyle)
    const nextIndex = (index + (forward ? 1 : -1) + LYRICS_ANIMATION_STYLES.length) % LYRICS_ANIMATION_STYLES.length
    setAnimationStyle(LYRICS_ANIMATION_STYLES[nextIndex].id)
    const nextButton = event.currentTarget.children[nextIndex]
    if (nextButton instanceof HTMLElement) {
      nextButton.focus()
    }
  }, [animationStyle, setAnimationStyle])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '2px 2px 10px' }}>
      <div
        role="radiogroup"
        aria-label="Lyrics animation style"
        onKeyDown={handleStyleKey}
        style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6 }}
      >
        {LYRICS_ANIMATION_STYLES.map((definition) => {
          const selected = definition.id === animationStyle
          return (
            <button
              key={definition.id}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              title={definition.description}
              onClick={() => setAnimationStyle(definition.id)}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
                padding: 5,
                border: 0,
                borderRadius: 11,
                textAlign: 'left',
                cursor: 'pointer',
                font: 'inherit',
                color: '#fff',
                background: selected ? 'rgba(212,166,74,0.16)' : 'rgba(255,255,255,0.03)',
                boxShadow: selected ? `inset 0 0 0 1.5px ${ACCENT}` : 'inset 0 0 0 1px rgba(255,255,255,0.07)',
                transition: 'background 0.16s ease, box-shadow 0.16s ease'
              }}
            >
              <StylePreview definition={definition} intensity={animationIntensity} />
              <span style={{ fontSize: 12, fontWeight: 600, padding: '0 3px' }}>{definition.label}</span>
            </button>
          )
        })}
      </div>

      <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.62)', padding: '0 3px' }}>{active.description}</div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '0 3px' }}>
        <SliderRow
          label="Speed"
          value={animationSpeed}
          min={LYRICS_ANIMATION_SPEED_MIN}
          max={LYRICS_ANIMATION_SPEED_MAX}
          step={LYRICS_ANIMATION_SPEED_STEP}
          format={(value) => `${value.toFixed(2).replace(/0$/, '')}x`}
          disabled={controlsLocked}
          onChange={setAnimationSpeed}
        />
        <SliderRow
          label="Intensity"
          value={animationIntensity}
          min={LYRICS_ANIMATION_INTENSITY_MIN}
          max={LYRICS_ANIMATION_INTENSITY_MAX}
          step={LYRICS_ANIMATION_INTENSITY_STEP}
          format={(value) => `${Math.round(value * 100)}%`}
          disabled={controlsLocked || !active.supportsIntensity}
          onChange={setAnimationIntensity}
        />
      </div>

      <div
        role="radiogroup"
        aria-label="Lyrics motion"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, 1fr)',
          gap: 2,
          padding: 2,
          borderRadius: 9,
          background: 'rgba(255,255,255,0.06)'
        }}
      >
        {MOTION_OPTIONS.map((option) => {
          const selected = option.value === motionMode
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              title={option.hint}
              onClick={() => setMotionMode(option.value)}
              style={{
                padding: '5px 0',
                border: 0,
                borderRadius: 7,
                font: 'inherit',
                fontSize: 11.5,
                fontWeight: 600,
                cursor: 'pointer',
                color: selected ? '#1a1306' : 'rgba(255,255,255,0.78)',
                background: selected ? ACCENT : 'transparent',
                transition: 'background 0.16s ease, color 0.16s ease'
              }}
            >
              {option.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

export const LyricsAnimationPicker = memo(LyricsAnimationPickerInner)
export default LyricsAnimationPicker
