(() => {
  const canvas = document.querySelector('#fx-canvas')
  if (!canvas) return
  const context = canvas.getContext('2d')
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')
  let width = 0
  let height = 0
  let particles = []
  let frame = 0

  function resize() {
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    width = window.innerWidth
    height = window.innerHeight
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    particles = Array.from({ length: 54 }, (_, index) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - .5) * .16,
      vy: (Math.random() - .5) * .13,
      radius: index % 9 === 0 ? 1.5 : .65 + Math.random() * .65,
      teal: index % 4 === 1
    }))
  }

  function draw() {
    context.clearRect(0, 0, width, height)
    for (const particle of particles) {
      particle.x += particle.vx
      particle.y += particle.vy
      if (particle.x < -20) particle.x = width + 20
      if (particle.x > width + 20) particle.x = -20
      if (particle.y < -20) particle.y = height + 20
      if (particle.y > height + 20) particle.y = -20
    }

    for (let first = 0; first < particles.length; first++) {
      for (let second = first + 1; second < particles.length; second++) {
        const a = particles[first]
        const b = particles[second]
        const distance = Math.hypot(a.x - b.x, a.y - b.y)
        if (distance > 122) continue
        const strength = (1 - distance / 122) * .16
        context.strokeStyle = `rgba(163, 214, 231, ${strength})`
        context.lineWidth = .65
        context.beginPath()
        context.moveTo(a.x, a.y)
        context.lineTo(b.x, b.y)
        context.stroke()
      }
    }

    for (const particle of particles) {
      const glow = context.createRadialGradient(particle.x, particle.y, 0, particle.x, particle.y, particle.radius * 5)
      glow.addColorStop(0, particle.teal ? 'rgba(144, 225, 213, .62)' : 'rgba(199, 232, 248, .6)')
      glow.addColorStop(1, 'rgba(150, 205, 230, 0)')
      context.fillStyle = glow
      context.beginPath()
      context.arc(particle.x, particle.y, particle.radius * 5, 0, Math.PI * 2)
      context.fill()
    }

    if (!reduce.matches) frame = requestAnimationFrame(draw)
  }

  window.addEventListener('resize', () => { cancelAnimationFrame(frame); resize(); draw() })
  document.addEventListener('visibilitychange', () => {
    cancelAnimationFrame(frame)
    if (!document.hidden) draw()
  })
  resize()
  draw()
})()
