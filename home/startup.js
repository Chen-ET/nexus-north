if (navigator.userAgent.includes('Windows')) document.body.classList.add('windows-titlebar')

const starField = document.querySelector('.star-field')
for (let index = 0; index < 85; index += 1) {
  const star = document.createElement('i')
  star.className = 'field-star'
  const size = Math.random() > 0.9 ? 2 : 1
  const opacity = 0.08 + Math.random() * 0.38
  star.style.width = `${size}px`
  star.style.height = `${size}px`
  star.style.left = `${Math.random() * 100}%`
  star.style.top = `${Math.random() * 100}%`
  star.style.setProperty('--min-opacity', String(opacity * 0.35))
  star.style.setProperty('--max-opacity', String(opacity))
  star.style.setProperty('--duration', `${1.8 + Math.random() * 3.8}s`)
  star.style.animationDelay = `${-Math.random() * 4}s`
  starField.appendChild(star)
}

const stars = [...document.querySelectorAll('.dipper-star')]
const segments = [...document.querySelectorAll('.progress-lines path')]
const starNames = ['摇光', '开阳', '玉衡', '天权', '天玑', '天璇', '天枢']
const percentLabel = document.querySelector('#startup-percent')
const currentStarLabel = document.querySelector('#current-star')
const statusLabel = document.querySelector('#startup-status')
const screen = document.querySelector('.startup-screen')

window.updateStartupProgress = value => {
  const progress = Math.max(0, Math.min(100, Number(value) || 0))
  const position = progress / 100 * 6
  percentLabel.textContent = String(Math.floor(progress)).padStart(2, '0')

  stars.forEach((star, index) => {
    star.classList.toggle('active', progress >= index / 6 * 100)
  })
  segments.forEach(segment => {
    const segmentIndex = Number(segment.dataset.segment)
    const portion = Math.max(0, Math.min(1, position - segmentIndex))
    segment.style.strokeDashoffset = String(1 - portion)
  })

  const starIndex = Math.min(6, Math.floor(position))
  currentStarLabel.textContent = progress >= 100 ? '北斗已连 · 准备完成' : `${starNames[starIndex]} · 正在启程`
  statusLabel.textContent = progress >= 100 ? '工作空间已准备就绪' : progress >= 85 ? '正在完成最后准备' : progress >= 55 ? '正在加载本地工作导航' : progress >= 25 ? '正在准备工作台连接' : '正在建立安全运行环境'
  screen.classList.toggle('completed', progress >= 100)
}

window.updateStartupProgress(0)
