/* eslint-disable */
// @ts-nocheck
import { escapeCatalogText as safe } from './common'
import { MOVIES, NEWS, formatScreeningStartDate, getMovieScreens, getMovieStatus } from './catalog'
import { badge } from './common'

export function runHome() {
  const comingSynopsisLimit = 110;
  const homeNewsLimit = 5;
  const timeoutIds = new Set();
  const cleanupHandlers = [];
  let revealObserver = null;

  function scheduleTimeout(callback, delay) {
    const timeoutId = window.setTimeout(function () {
      timeoutIds.delete(timeoutId);
      callback();
    }, delay);
    timeoutIds.add(timeoutId);
    return timeoutId;
  }
  // const featured = MOVIES.find(m => m.isFeature);
  // const nowShowingIds = [1, 3, 6, 7];
  // const nowShowing = MOVIES.filter(m => nowShowingIds.includes(m.id));
  const nowShowing = MOVIES.filter(movie => getMovieStatus(movie) === "now");
  const featured = nowShowing[0] || MOVIES[0];

  const nowShowingPreview = nowShowing;
  const coming = MOVIES.filter(m => getMovieStatus(m) === 'coming');

  // Hero
  // document.getElementById('hero-bg').style.backgroundImage = `url('${featured.image}')`;
  // document.getElementById('hero-title').textContent = featured.title;
  // document.getElementById('hero-meta').innerHTML =
  //   badge(featured.rating, true) +
  //   badge(featured.duration + '分') +
  //   badge(featured.genre.join(' / ')) +
  //   badge('監督：' + featured.director);
  // document.getElementById('hero-synopsis').textContent = featured.synopsis;
  // const heroDetailLink = document.getElementById('hero-detail-link');
  // if (heroDetailLink) {
  //   heroDetailLink.href = `detail.html?id=${featured.id}`;
  // }
  const heroBgA = document.getElementById("hero-bg-a");
  const heroBgB = document.getElementById("hero-bg-b");
  let activeBg = heroBgA;
  let nextBg = heroBgB;
  const heroTitle = document.getElementById("hero-title");
  const heroMeta = document.getElementById("hero-meta");
  const heroSynopsis = document.getElementById("hero-synopsis");
  const heroDetailLink = document.getElementById("hero-detail-link");
  const heroContent = document.querySelector(".hero-content");
  let heroIndex = 0;
  function updateHero(movie) {
    if (!movie || !heroContent || !activeBg || !nextBg || !heroTitle || !heroMeta || !heroSynopsis || !heroDetailLink) return;
    heroContent.style.opacity = 0;
    nextBg.style.backgroundImage = `url('${movie.image}')`;
    nextBg.offsetHeight;
    nextBg.style.opacity = 1;
    activeBg.style.opacity = 0;
    // requestAnimationFrame(() => {
    //   nextBg.style.opacity = 1;
    //   activeBg.style.opacity = 0;
    // });
    scheduleTimeout(() => {
      heroTitle.textContent = movie.title; 
      heroMeta.innerHTML =
        badge(movie.rating, true) +
        badge(movie.duration + "分") +
        badge(movie.genre.join(" / ")) +
        badge("監督：" + movie.director);
      heroSynopsis.textContent = truncateText(movie.synopsis, 200);
      heroDetailLink.href = `detail.html?id=${movie.id}`;
      heroContent.style.opacity = 1;
    }, 1000/2);
    [activeBg, nextBg] = [nextBg, activeBg];
  }
  if (featured && heroBgA && heroBgB && heroTitle && heroMeta && heroSynopsis && heroDetailLink) {
    heroBgA.style.backgroundImage = `url('${featured.image}')`;
    heroBgA.style.opacity = 1;
    heroBgB.style.opacity = 0;
    heroTitle.textContent = featured.title;
    heroMeta.innerHTML =
      badge(featured.rating, true) +
      badge(featured.duration + "分") +
      badge(featured.genre.join(" / ")) +
      badge("監督：" + featured.director);
    heroSynopsis.textContent = truncateText(featured.synopsis, 200);
    heroDetailLink.href = `detail.html?id=${featured.id}`;
  }
  const heroInterval = window.setInterval(() => {
    if (!nowShowing.length) return;
    heroIndex++;
    if (heroIndex >= nowShowing.length) {
        heroIndex = 0;
    }
    updateHero(nowShowing[heroIndex]);
  }, 10000/2);

  // Ticker
  const tickerHTML = [...NEWS, ...NEWS].map(n =>
    `<span class="ticker-item"><span>${n.tag}</span>${n.title}</span>`
  ).join('');
  const inner = document.getElementById('ticker-inner');
  inner.innerHTML = tickerHTML + tickerHTML;

  // Now Showing
  document.getElementById('now-showing-grid').innerHTML = nowShowingPreview.map(m => `
    <a href="detail.html?id=${m.id}" class="movie-card">
      ${m.image
        ? `<img src="${safe(m.image)}" alt="${safe(m.title)}" class="movie-card-poster">`
        : `<div class="movie-card-poster-placeholder"><span class="ph-label">poster</span></div>`}
      <div class="movie-card-overlay">
        <button class="movie-card-overlay-btn">詳細を見る</button>
      </div>
      <div class="movie-card-body">
        <div class="movie-card-rating">${safe(m.rating)}</div>
        <div class="movie-card-title">${safe(m.title)}</div>
        <div class="movie-card-meta">
          <span>${m.duration}分</span>
          <span>${formatScreens(m)}</span>
        </div>
        <div class="movie-card-genres">
          ${m.genre.map(g => `<span class="genre-tag">${safe(g)}</span>`).join('')}
        </div>
      </div>
    </a>
  `).join('');

  // Coming Soon
  document.getElementById('coming-grid').innerHTML = coming.map(m => `
    <a href="detail.html?id=${m.id}" class="coming-card">
      <div class="coming-poster-wrap">
        ${m.image
          ? `<img src="${safe(m.image)}" alt="${safe(m.title)}" class="coming-poster">`
          : `<div class="coming-poster-placeholder">NO IMAGE</div>`}
      </div>
      <div class="coming-body">
        <div class="coming-release">${formatScreeningStartDate(m)} 上映開始予定</div>
        <div class="coming-title">${safe(m.title)}</div>
        <div class="coming-title-en">${safe(m.titleEn)}</div>
        <div class="coming-badges">
          ${badge(m.rating, true)}
          ${m.genre.map(g => badge(g)).join('')}
        </div>
        <p class="coming-synopsis">${safe(truncateText(m.synopsis, comingSynopsisLimit))}</p>
      </div>
    </a>
  `).join('');

  const nowShowingMoreLink = document.getElementById('now-showing-more-link');
  const nowShowingMoreCount = document.getElementById('now-showing-more-count');
  if (nowShowingMoreLink && nowShowingMoreCount) {
    nowShowingMoreLink.hidden = true;
    nowShowingMoreCount.textContent = '';
  }

  // News
  document.getElementById('home-news-list').innerHTML = NEWS.slice(0, homeNewsLimit).map(n => `
    <a href="news.html?id=${n.id}" class="news-item">
      <span class="news-date">${n.date}</span>
      <span class="news-tag" data-tag="${n.tag}">${n.tag}</span>
      <span class="news-title">${n.title}</span>
    </a>
  `).join('');

function truncateText(text, maxLength) {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(normalized);
  if (chars.length <= maxLength) return normalized;
  return chars.slice(0, maxLength).join('').trimEnd() + '……';
}

// Parallax: hero background scrolls slower than page
(function () {
  var bg = document.getElementById('hero-bg');
  if (!bg) return;
  bg.style.transition = 'filter 0.3s';
  function onScroll() {
    bg.style.transform = 'translateY(' + Math.round(window.pageYOffset * 0.4) + 'px)';
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  cleanupHandlers.push(function () { window.removeEventListener('scroll', onScroll); });
}());

// Scroll reveal: fade-in as elements enter viewport
(function () {
  var fullEls = document.querySelectorAll('.feature-item, .news-item, .coming-card');
  var fadeEls = document.querySelectorAll('.movie-card');
  fullEls.forEach(function (el) { el.classList.add('js-reveal-full'); });
  fadeEls.forEach(function (el) { el.classList.add('js-reveal-fade'); });

  revealObserver = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (!entry.isIntersecting) return;
      var siblings = Array.from(entry.target.parentNode.children);
      var delay = (siblings.indexOf(entry.target) % 4) * 80;
      scheduleTimeout(function () { entry.target.classList.add('is-visible'); }, delay);
      revealObserver.unobserve(entry.target);
    });
  }, { threshold: 0.08, rootMargin: '0px 0px -20px 0px' });

  fullEls.forEach(function (el) { revealObserver.observe(el); });
  fadeEls.forEach(function (el) { revealObserver.observe(el); });
}());

// 3D tilt: movie cards rotate toward cursor
(function () {
  document.querySelectorAll('.movie-card').forEach(function (card) {
    function onMouseMove(e) {
      var r = card.getBoundingClientRect();
      var x = (e.clientX - r.left) / r.width - 0.5;
      var y = (e.clientY - r.top) / r.height - 0.5;
      card.style.transform = 'translateY(-4px) perspective(800px) rotateX(' + (-y * 8).toFixed(2) + 'deg) rotateY(' + (x * 8).toFixed(2) + 'deg)';
    }
    function onMouseLeave() {
      card.style.transform = '';
    }
    card.addEventListener('mousemove', onMouseMove);
    card.addEventListener('mouseleave', onMouseLeave);
    cleanupHandlers.push(function () {
      card.removeEventListener('mousemove', onMouseMove);
      card.removeEventListener('mouseleave', onMouseLeave);
    });
  });
}());

return function cleanupHome() {
  window.clearInterval(heroInterval);
  timeoutIds.forEach(function (timeoutId) { window.clearTimeout(timeoutId); });
  timeoutIds.clear();
  revealObserver?.disconnect();
  cleanupHandlers.forEach(function (cleanup) { cleanup(); });
};
}

function formatScreens(movie) {
  const screens = getMovieScreens(movie);
  return screens.length ? `スクリーン ${screens.join('・')}` : '上映情報準備中';
}
