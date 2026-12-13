(() => {
  const canvas = document.querySelector('#fx-canvas')
  const root = document.documentElement
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)')
  const context = canvas ? canvas.getContext('2d', { alpha: true, desynchronized: true }) : null
  const FRAME_INTERVAL = 1000 / 30
  const LINK_DISTANCE = 122
  const LINK_ALPHA = [.055, .11, .16]
  let width = 0
  let height = 0
  let particles = []
  let frame = 0
  let lastDraw = 0
  let paused = false

  // 辉光贴图只生成一次：原来每帧给每个粒子新建径向渐变（54 个/帧）非常费。
  function glowSprite(inner) {
    const size = 72
    const sprite = document.createElement('canvas')
    sprite.width = size
    sprite.height = size
    const paint = sprite.getContext('2d')
    const gradient = paint.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
    gradient.addColorStop(0, inner)
    gradient.addColorStop(1, 'rgba(150, 205, 230, 0)')
    paint.fillStyle = gradient
    paint.fillRect(0, 0, size, size)
    return sprite
  }

  const sprites = {
    teal: glowSprite('rgba(144, 225, 213, .62)'),
    ice: glowSprite('rgba(199, 232, 248, .6)')
  }

  function resize() {
    if (!canvas || !context) return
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
    if (!context) return
    context.clearRect(0, 0, width, height)
    for (const particle of particles) {
      particle.x += particle.vx
      particle.y += particle.vy
      if (particle.x < -20) particle.x = width + 20
      if (particle.x > width + 20) particle.x = -20
      if (particle.y < -20) particle.y = height + 20
      if (particle.y > height + 20) particle.y = -20
    }

    // 连线按距离分 3 档，一档一次 stroke：原来每条线都单独 beginPath/stroke。
    const buckets = [[], [], []]
    for (let first = 0; first < particles.length; first++) {
      const a = particles[first]
      for (let second = first + 1; second < particles.length; second++) {
        const b = particles[second]
        const dx = a.x - b.x
        const dy = a.y - b.y
        if (dx > LINK_DISTANCE || dx < -LINK_DISTANCE || dy > LINK_DISTANCE || dy < -LINK_DISTANCE) continue
        const distance = Math.sqrt(dx * dx + dy * dy)
        if (distance > LINK_DISTANCE) continue
        const strength = 1 - distance / LINK_DISTANCE
        buckets[strength < .34 ? 0 : strength < .67 ? 1 : 2].push(a, b)
      }
    }
    context.lineWidth = .65
    for (let index = 0; index < buckets.length; index++) {
      const points = buckets[index]
      if (!points.length) continue
      context.strokeStyle = `rgba(163, 214, 231, ${LINK_ALPHA[index]})`
      context.beginPath()
      for (let index2 = 0; index2 < points.length; index2 += 2) {
        context.moveTo(points[index2].x, points[index2].y)
        context.lineTo(points[index2 + 1].x, points[index2 + 1].y)
      }
      context.stroke()
    }

    for (const particle of particles) {
      const size = particle.radius * 10
      context.drawImage(particle.teal ? sprites.teal : sprites.ice, particle.x - size / 2, particle.y - size / 2, size, size)
    }
  }

  function loop(timestamp) {
    frame = requestAnimationFrame(loop)
    if (timestamp - lastDraw < FRAME_INTERVAL - 1) return
    lastDraw = timestamp
    draw()
  }

  function start() {
    if (paused || frame) return
    if (reduce.matches) { draw(); return }
    lastDraw = 0
    frame = requestAnimationFrame(loop)
  }

  function stop() {
    if (!frame) return
    cancelAnimationFrame(frame)
    frame = 0
  }

  function setPaused(next) {
    if (next === paused) return
    paused = next
    root.classList.toggle('is-effects-paused', paused)
    if (paused) stop()
    else start()
    document.dispatchEvent(new CustomEvent('nexus:effects', { detail: { paused } }))
  }

  const shouldPause = () => document.hidden || !document.hasFocus()

  resize()
  // 窗口在启动时不一定已经拿到焦点，先按当前状态决定是否播放。
  paused = shouldPause()
  root.classList.toggle('is-effects-paused', paused)
  if (!paused) start()
  else draw()

  window.addEventListener('resize', () => {
    stop()
    resize()
    draw()
    if (!paused) start()
  })
  window.addEventListener('focus', () => setPaused(shouldPause()))
  window.addEventListener('blur', () => setPaused(true))
  document.addEventListener('visibilitychange', () => setPaused(shouldPause()))
  // 启动时页面可能比窗口更早完成加载，补几次焦点校准，避免动画一直停在暂停态。
  for (const delay of [200, 800, 2000]) window.setTimeout(() => setPaused(shouldPause()), delay)
  reduce.addEventListener('change', () => {
    stop()
    if (reduce.matches) draw()
    else start()
  })
})()
