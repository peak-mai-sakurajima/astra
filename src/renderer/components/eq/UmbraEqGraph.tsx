import { useMemo, useRef, useState, type FC, type MouseEvent as ReactMouseEvent } from 'react'
import {
  EQ_W,
  EQ_H,
  xToFreq,
  freqToX,
  dbToY,
  yToDb,
  clampFreq,
  clampGainDb,
  clampX,
  clampY,
  curvePoints
} from '../../utils/umbraAudio'
import type { EQBand } from '../../types/audio'

interface UmbraEqGraphProps {
  bands: EQBand[]
  sampleRate?: number
  enabled?: boolean
  onBandChange: (index: number, updates: Partial<EQBand>) => void
  onBandCommit?: () => void
}

const FREQ_GRID = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]
const DB_GRID = [-30, -20, -10, 0, 10, 20, 30]

function formatFreq(f: number): string {
  if (f >= 1000) {
    const k = f / 1000
    return `${k >= 10 ? Math.round(k) : (Math.round(k * 10) / 10)}k`
  }
  return `${Math.round(f)}`
}

function formatDb(db: number): string {
  const r = Math.round(db * 10) / 10
  if (r === 0) return '0'
  return `${r > 0 ? '+' : ''}${Number.isInteger(r) ? r : r.toFixed(1)}`
}

const ZONES = [
  { label: 'BASS', x1: 0, x2: freqToX(160) },
  { label: 'MID', x1: freqToX(160), x2: freqToX(2560) },
  { label: 'TREBLE', x1: freqToX(2560), x2: freqToX(10240) },
  { label: 'AIR', x1: freqToX(10240), x2: EQ_W }
]

export const UmbraEqGraph: FC<UmbraEqGraphProps> = ({
  bands,
  sampleRate = 48000,
  enabled = true,
  onBandChange,
  onBandCommit
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const [activeBandIndex, setActiveBandIndex] = useState<number | null>(null)
  const [hoverBandIndex, setHoverBandIndex] = useState<number | null>(null)
  const draggingRef = useRef<number | null>(null)

  // Combined master curve points
  const combinedPoints = useMemo(() => {
    if (!enabled || bands.length === 0) {
      return [
        [0, dbToY(0)],
        [EQ_W, dbToY(0)]
      ] as Array<[number, number]>
    }
    return curvePoints(
      bands.map((b) => ({
        type: b.type,
        frequency: b.frequency,
        q: b.Q,
        gain: b.gain
      })),
      sampleRate,
      2
    )
  }, [bands, enabled, sampleRate])

  // Ghost curve for hovered/dragged band
  const ghostPoints = useMemo(() => {
    const targetIdx = draggingRef.current ?? hoverBandIndex
    if (targetIdx === null || targetIdx < 0 || targetIdx >= bands.length || !enabled) {
      return null
    }
    const b = bands[targetIdx]
    if (!b || Math.abs(b.gain) < 0.2) return null
    return curvePoints(
      [{ type: b.type, frequency: b.frequency, q: b.Q, gain: b.gain }],
      sampleRate,
      3
    )
  }, [bands, enabled, hoverBandIndex, sampleRate])

  const masterPath = useMemo(() => {
    if (combinedPoints.length === 0) return ''
    return 'M' + combinedPoints.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L')
  }, [combinedPoints])

  const masterFillPath = useMemo(() => {
    if (combinedPoints.length === 0) return ''
    const zeroY = dbToY(0)
    return `${masterPath} L ${EQ_W} ${zeroY} L 0 ${zeroY} Z`
  }, [combinedPoints, masterPath])

  const ghostPath = useMemo(() => {
    if (!ghostPoints || ghostPoints.length === 0) return ''
    return 'M' + ghostPoints.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join(' L')
  }, [ghostPoints])

  // Mouse / Drag Handlers
  const handlePointerDown = (index: number, e: ReactMouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    draggingRef.current = index
    setActiveBandIndex(index)

    const onPointerMove = (moveEvt: MouseEvent) => {
      if (draggingRef.current === null || !svgRef.current) return
      const rect = svgRef.current.getBoundingClientRect()
      const rawX = ((moveEvt.clientX - rect.left) / rect.width) * EQ_W
      const rawY = ((moveEvt.clientY - rect.top) / rect.height) * EQ_H

      const cx = clampX(rawX)
      const cy = clampY(rawY)

      const targetIdx = draggingRef.current
      const currentBand = bands[targetIdx]
      if (!currentBand) return

      const newFreq = clampFreq(xToFreq(cx))
      const newGain = clampGainDb(yToDb(cy))

      onBandChange(targetIdx, {
        frequency: Math.round(newFreq),
        gain: Math.round(newGain * 10) / 10
      })
    }

    const onPointerUp = () => {
      draggingRef.current = null
      window.removeEventListener('mousemove', onPointerMove)
      window.removeEventListener('mouseup', onPointerUp)
      onBandCommit?.()
    }

    window.addEventListener('mousemove', onPointerMove)
    window.addEventListener('mouseup', onPointerUp)
  }

  const handleBandDoubleClick = (index: number, e: ReactMouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    onBandChange(index, { gain: 0 })
    onBandCommit?.()
  }

  const activeOrHovered = activeBandIndex ?? hoverBandIndex
  const activeBand = activeOrHovered !== null ? bands[activeOrHovered] : null

  return (
    <div className="umbra-eq-graph-container" style={{ position: 'relative', width: '100%', userSelect: 'none' }}>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${EQ_W} ${EQ_H}`}
        className="umbra-eq-svg"
        style={{
          width: '100%',
          height: '240px',
          display: 'block',
          background: 'rgba(10, 13, 20, 0.75)',
          borderRadius: 8,
          border: '1px solid rgba(255, 255, 255, 0.08)',
          boxShadow: 'inset 0 1px 12px rgba(0, 0, 0, 0.5)'
        }}
      >
        <defs>
          <linearGradient id="umbraCurveFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(56, 189, 248, 0.35)" />
            <stop offset="50%" stopColor="rgba(56, 189, 248, 0.08)" />
            <stop offset="100%" stopColor="rgba(56, 189, 248, 0.0)" />
          </linearGradient>
          <linearGradient id="umbraCurveNegativeFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="rgba(244, 63, 94, 0.0)" />
            <stop offset="100%" stopColor="rgba(244, 63, 94, 0.25)" />
          </linearGradient>
          <filter id="umbraGlow" x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="3" result="blur" />
            <feComposite in="SourceGraphic" in2="blur" operator="over" />
          </filter>
        </defs>

        {/* Zone Labels */}
        <g className="umbra-zones" opacity="0.35">
          {ZONES.map((z) => (
            <text
              key={z.label}
              x={(z.x1 + z.x2) / 2}
              y={24}
              textAnchor="middle"
              fill="rgba(255, 255, 255, 0.4)"
              fontSize="10"
              fontWeight="700"
              letterSpacing="1.5"
            >
              {z.label}
            </text>
          ))}
        </g>

        {/* dB Horizontal Grid Lines */}
        <g className="umbra-db-grid">
          {DB_GRID.map((db) => {
            const y = dbToY(db)
            const isZero = db === 0
            return (
              <g key={`db-${db}`}>
                <line
                  x1={0}
                  y1={y}
                  x2={EQ_W}
                  y2={y}
                  stroke={isZero ? 'rgba(255, 255, 255, 0.25)' : 'rgba(255, 255, 255, 0.06)'}
                  strokeWidth={isZero ? 1.2 : 0.8}
                  strokeDasharray={isZero ? undefined : '3 3'}
                />
                <text
                  x={8}
                  y={y - 3}
                  fill={isZero ? 'rgba(255, 255, 255, 0.6)' : 'rgba(255, 255, 255, 0.25)'}
                  fontSize="9"
                  fontFamily="monospace"
                >
                  {formatDb(db)} dB
                </text>
              </g>
            )
          })}
        </g>

        {/* Frequency Vertical Grid Lines */}
        <g className="umbra-freq-grid">
          {FREQ_GRID.map((f) => {
            const x = freqToX(f)
            return (
              <g key={`freq-${f}`}>
                <line
                  x1={x}
                  y1={0}
                  x2={x}
                  y2={EQ_H}
                  stroke="rgba(255, 255, 255, 0.05)"
                  strokeWidth={0.8}
                  strokeDasharray="3 3"
                />
                <text
                  x={x}
                  y={EQ_H - 8}
                  textAnchor="middle"
                  fill="rgba(255, 255, 255, 0.3)"
                  fontSize="9"
                  fontFamily="monospace"
                >
                  {formatFreq(f)}
                </text>
              </g>
            )
          })}
        </g>

        {/* Ghost Curve (Active Band Only) */}
        {ghostPath && (
          <path
            d={ghostPath}
            fill="none"
            stroke="rgba(244, 114, 182, 0.65)"
            strokeWidth={1.5}
            strokeDasharray="4 3"
          />
        )}

        {/* Master Curve Fill */}
        {masterFillPath && (
          <path
            d={masterFillPath}
            fill="url(#umbraCurveFill)"
            opacity={enabled ? 1 : 0.2}
          />
        )}

        {/* Master Curve Stroke */}
        {masterPath && (
          <path
            d={masterPath}
            fill="none"
            stroke={enabled ? 'rgb(56, 189, 248)' : 'rgba(255, 255, 255, 0.3)'}
            strokeWidth={2.4}
            filter={enabled ? 'url(#umbraGlow)' : undefined}
          />
        )}

        {/* Draggable Band Nodes */}
        {bands.map((band, idx) => {
          const cx = freqToX(band.frequency)
          const cy = dbToY(band.gain)
          const isCurrentActive = activeBandIndex === idx
          const isCurrentHover = hoverBandIndex === idx
          const isHighlighted = isCurrentActive || isCurrentHover
          const isLowshelf = band.type === 'lowshelf'
          const isHighshelf = band.type === 'highshelf'

          return (
            <g
              key={band.id || `umbra-node-${idx}`}
              className="umbra-band-node"
              onMouseDown={(e) => handlePointerDown(idx, e)}
              onDoubleClick={(e) => handleBandDoubleClick(idx, e)}
              onMouseEnter={() => setHoverBandIndex(idx)}
              onMouseLeave={() => setHoverBandIndex((prev) => (prev === idx ? null : prev))}
              style={{ cursor: 'grab' }}
            >
              {/* Outer halo */}
              <circle
                cx={cx}
                cy={cy}
                r={isHighlighted ? 12 : 8}
                fill={isHighlighted ? 'rgba(56, 189, 248, 0.25)' : 'rgba(56, 189, 248, 0.08)'}
                stroke={isHighlighted ? 'rgb(56, 189, 248)' : 'rgba(56, 189, 248, 0.5)'}
                strokeWidth={1.5}
                style={{ transition: 'r 0.15s ease' }}
              />

              {/* Center core */}
              <circle
                cx={cx}
                cy={cy}
                r={isHighlighted ? 5 : 3.5}
                fill={isLowshelf || isHighshelf ? '#f59e0b' : '#38bdf8'}
              />

              {/* Index Number inside or above */}
              <text
                x={cx}
                y={cy - 10}
                textAnchor="middle"
                fill={isHighlighted ? '#fff' : 'rgba(255, 255, 255, 0.6)'}
                fontSize="9"
                fontWeight="700"
                fontFamily="sans-serif"
                pointerEvents="none"
              >
                {idx + 1}
              </text>
            </g>
          )
        })}
      </svg>

      {/* Floating Readout Tooltip */}
      {activeBand && activeOrHovered !== null && (
        <div
          style={{
            position: 'absolute',
            top: 10,
            right: 12,
            background: 'rgba(15, 23, 42, 0.92)',
            border: '1px solid rgba(56, 189, 248, 0.4)',
            borderRadius: 6,
            padding: '4px 10px',
            fontSize: '0.75rem',
            color: '#f8fafc',
            fontFamily: 'JetBrains Mono, monospace',
            display: 'flex',
            gap: 10,
            pointerEvents: 'none',
            backdropFilter: 'blur(8px)',
            boxShadow: '0 4px 12px rgba(0, 0, 0, 0.4)'
          }}
        >
          <span>Band {activeOrHovered + 1} ({activeBand.type})</span>
          <span style={{ color: '#38bdf8' }}>{formatFreq(activeBand.frequency)} Hz</span>
          <span style={{ color: activeBand.gain > 0 ? '#4ade80' : activeBand.gain < 0 ? '#f43f5e' : '#94a3b8' }}>
            {formatDb(activeBand.gain)} dB
          </span>
          <span style={{ color: '#e2e8f0' }}>Q: {activeBand.Q.toFixed(2)}</span>
        </div>
      )}
    </div>
  )
}

export default UmbraEqGraph
