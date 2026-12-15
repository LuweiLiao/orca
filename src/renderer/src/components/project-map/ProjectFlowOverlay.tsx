import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { useWindowStreamVisible } from '@/lib/window-activity/use-window-stream-visibility'
import {
  admitFlowParticle,
  FLOW_PARTICLE_MS,
  holdFlowSignal,
  releaseFlowParticle,
  settleHeldFlowSignals,
  type HeldFlowSignal,
  type FlowParticle,
  type FlowRoute
} from './project-flow-particles'
import type { FlowSignal, FlowSignalBus } from './project-flow-signal'
import './project-flow.css'

const HELD_RETRY_MS = 80

type Props = {
  bus: FlowSignalBus
  /** Where a signal's two nodes are joined on the surface; null when it cannot be drawn. */
  resolve: (signal: FlowSignal) => FlowRoute | null
}

// Why: a flight is display only, so a signal seen while hidden or with reduced motion is dropped.
export function ProjectFlowOverlay({ bus, resolve }: Props): React.JSX.Element | null {
  const reducedMotion = usePrefersReducedMotion()
  const windowVisible = useWindowStreamVisible(0)
  const running = windowVisible && !reducedMotion
  const [particles, setParticles] = useState<readonly FlowParticle[]>([])
  const resolveRoute = useEffectEvent((signal: Parameters<typeof resolve>[0]) => resolve(signal))
  const heldRef = useRef<readonly HeldFlowSignal[]>([])

  useEffect(() => {
    if (!running) {
      return
    }
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const scheduleRetry = (): void => {
      if (!disposed && timer === undefined) {
        timer = setTimeout(retryHeld, HELD_RETRY_MS)
      }
    }
    // Why: a signal can arrive before the render that draws its node, so it is retried briefly.
    const retryHeld = (): void => {
      timer = undefined
      if (disposed) {
        return
      }
      const settled = settleHeldFlowSignals(
        heldRef.current,
        (held) => resolveRoute(held),
        Date.now()
      )
      heldRef.current = settled.held
      if (settled.particles.length > 0) {
        setParticles((current) => settled.particles.reduce(admitFlowParticle, current))
      }
      if (settled.held.length > 0) {
        scheduleRetry()
      }
    }
    const unsubscribe = bus.subscribe((signal) => {
      const route = resolveRoute(signal)
      if (route) {
        setParticles((current) =>
          admitFlowParticle(current, { id: signal.id, tone: signal.tone, ...route })
        )
        return
      }
      heldRef.current = holdFlowSignal(heldRef.current, signal, Date.now())
      scheduleRetry()
    })
    return () => {
      disposed = true
      unsubscribe()
      if (timer !== undefined) {
        clearTimeout(timer)
      }
      heldRef.current = []
      setParticles([])
    }
  }, [bus, running])

  if (!running || particles.length === 0) {
    return null
  }
  return (
    <div aria-hidden data-project-flow-layer="" className="project-flow-layer">
      {particles.map((particle) => (
        <ProjectFlowParticle
          key={particle.id}
          particle={particle}
          onDone={() => setParticles((current) => releaseFlowParticle(current, particle.id))}
        />
      ))}
    </div>
  )
}

function ProjectFlowParticle({
  particle,
  onDone
}: {
  particle: FlowParticle
  onDone: () => void
}): React.JSX.Element {
  const done = useEffectEvent(() => onDone())
  useEffect(() => {
    // Why: animationend does not fire in a window that stopped painting, and the dot must go.
    const timer = window.setTimeout(() => done(), FLOW_PARTICLE_MS + 150)
    return () => window.clearTimeout(timer)
  }, [])
  return (
    <span
      data-project-flow-particle=""
      data-tone={particle.tone}
      data-reverse={particle.reverse || undefined}
      className="project-flow-particle"
      style={{
        offsetPath: `path("${particle.path}")`,
        animationDuration: `${FLOW_PARTICLE_MS}ms`
      }}
      onAnimationEnd={() => onDone()}
    />
  )
}
