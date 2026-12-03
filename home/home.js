requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add('page-ready')))

const carousel = document.querySelector('#carousel')
const slides = [...document.querySelectorAll('.carousel-slide')]
const dots = [...document.querySelectorAll('[data-slide]')]
const currentLabel = document.querySelector('#carousel-current')
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
let current = 0
let timer

function showSlide(index) {
  current = (index + slides.length) % slides.length
  slides.forEach((slide, position) => {
    const active = position === current
    slide.classList.toggle('active', active)
    slide.setAttribute('aria-hidden', String(!active))
    slide.inert = !active
  })
  dots.forEach((dot, position) => {
    const active = position === current
    dot.classList.toggle('active', active)
    dot.setAttribute('aria-pressed', String(active))
  })
  currentLabel.textContent = String(current + 1).padStart(2, '0')
}

function stopAutoPlay() {
  if (timer) clearInterval(timer)
  timer = undefined
}

function startAutoPlay() {
  stopAutoPlay()
  if (!reduceMotion.matches) timer = setInterval(() => showSlide(current + 1), 5000)
}

function selectSlide(index) {
  showSlide(index)
  startAutoPlay()
}

document.querySelector('#carousel-prev').addEventListener('click', () => selectSlide(current - 1))
document.querySelector('#carousel-next').addEventListener('click', () => selectSlide(current + 1))
dots.forEach(dot => dot.addEventListener('click', () => selectSlide(Number(dot.dataset.slide))))
carousel.addEventListener('mouseenter', stopAutoPlay)
carousel.addEventListener('mouseleave', startAutoPlay)
carousel.addEventListener('focusin', stopAutoPlay)
carousel.addEventListener('focusout', startAutoPlay)
document.addEventListener('visibilitychange', () => document.hidden ? stopAutoPlay() : startAutoPlay())

const newsItems = [...document.querySelectorAll('.news-item')]
for (const item of newsItems) {
  item.addEventListener('toggle', () => {
    if (!item.open) return
    for (const other of newsItems) {
      if (other !== item) other.open = false
    }
  })
}

document.querySelector('a[href="#security-news"]').addEventListener('click', () => {
  document.querySelector('#security-news').open = true
})

document.querySelector('#copyright-year').textContent = String(new Date().getFullYear())
showSlide(0)
startAutoPlay()
