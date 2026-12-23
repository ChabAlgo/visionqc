import { safeStorageSet, state } from "./state.js";
import { EXPECTED_AGENT_VERSION, NOTIFICATION_KEY, PAGE_KEY, THEME_KEY, VERSION } from "./config.js";
import { formatSimulationLogTime } from "../simulation/status.js";
import { $, $$, escapeHtml } from "../shared/format.js";
import { handleDelegatedClick } from "./events.js";
import { closeAnalysisDropdowns, flushPendingAnalysisRender, flushPendingLiveUiRender } from "../analysis/controls.js";
import { closeModal } from "../viewer/move.js";
import { changeModalImage, closeChartModal } from "../viewer/modal.js";
import { runAction } from "./actions.js";
import { renderCurrentPage } from "./router.js";
import { updateGlobalSimulationProgress } from "../simulation/execution.js";
  function notificationItems() {
    if (!Array.isArray(state.notifications)) state.notifications = [];
    return state.notifications;
  }

  function persistNotifications() {
    safeStorageSet(NOTIFICATION_KEY, JSON.stringify(notificationItems().slice(-300)));
  }

  function addNotification(message, level = 'ERROR') {
    const text = String(message || '').trim();
    if (!text) return;
    const normalizedLevel = String(level || 'ERROR').toUpperCase();
    const items = notificationItems();
    const previous = items[items.length - 1];
    if (previous && previous.message === text && previous.level === normalizedLevel && Date.now() - Number(previous.createdAt || 0) < 2000) return;
    items.push({ id:`n${Date.now()}_${Math.random().toString(36).slice(2,8)}`, createdAt:Date.now(), time:formatSimulationLogTime(new Date()), level:normalizedLevel, message:text, read:false });
    if (items.length > 300) items.splice(0, items.length - 300);
    persistNotifications();
    renderNotificationCenter();
  }

  function renderNotificationCenter() {
    const items = notificationItems();
    const unread = items.filter(item => !item.read).length;
    const badge = $('#vq43-notification-count');
    if (badge) {
      badge.textContent = unread > 99 ? '99+' : String(unread);
      badge.hidden = unread === 0;
    }
    const list = $('#vq43-notification-list');
    if (list) list.innerHTML = items.length ? [...items].reverse().map(item => `<article class="vq43-notification-row ${escapeHtml(String(item.level || 'info').toLowerCase())}"><header><time>${escapeHtml(item.time || '')}</time><b>[${escapeHtml(item.level || 'INFO')}]</b></header><p>${escapeHtml(item.message || '')}</p></article>`).join('') : '<div class="vq43-notification-empty">기록된 오류·경고가 없습니다.</div>';
  }

  function openNotificationCenter() {
    state.notificationPanelOpen = true;
    notificationItems().forEach(item => { item.read = true; });
    persistNotifications();
    $('#vq43-notification-panel')?.classList.add('open');
    renderNotificationCenter();
  }

  function closeNotificationCenter() {
    state.notificationPanelOpen = false;
    $('#vq43-notification-panel')?.classList.remove('open');
  }

  function clearNotifications() {
    state.notifications = [];
    persistNotifications();
    renderNotificationCenter();
  }

  function showToast(message, error = false) {
    const toast = $('#vq43-toast');
    if (!toast) return;
    if (error) addNotification(message, 'ERROR');
    toast.textContent = message;
    toast.classList.toggle('error', error);
    toast.classList.add('show');
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove('show'), error ? 6500 : 4200);
  }

  function menuIconSvg() {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>';
  }

  function railIconSvg(name) {
    const paths = {
      main:'<rect x="3" y="3" width="7" height="7" rx="1.4"/><rect x="14" y="3" width="7" height="4" rx="1.4"/><rect x="14" y="11" width="7" height="10" rx="1.4"/><rect x="3" y="14" width="7" height="7" rx="1.4"/>',
      analysis:'<path d="M4 19V5"/><path d="M4 19h16"/><path d="m7 15 4-4 3 2 5-6"/><circle cx="7" cy="15" r="1"/><circle cx="11" cy="11" r="1"/><circle cx="14" cy="13" r="1"/><circle cx="19" cy="7" r="1"/>',
      classification:'<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="9" r="1.5"/><path d="m5 17 4-4 3 3 2-2 5 4"/><path d="m15 7 1.5 1.5L19 6"/>',
      history:'<path d="M7 3h8l3 3v15H7z"/><path d="M15 3v4h4"/><path d="M10 12h5M10 16h5"/>',
      simulation:'<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4z"/>',
      settings:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.12 2.12-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1.03 1.55V20.3h-3v-.09A1.7 1.7 0 0 0 10.68 18.66a1.7 1.7 0 0 0-1.88.34l-.06.06-2.12-2.12.06-.06A1.7 1.7 0 0 0 7.02 15a1.7 1.7 0 0 0-1.55-1.03H5.4v-3h.07A1.7 1.7 0 0 0 7.02 9.94a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.12-2.12.06.06a1.7 1.7 0 0 0 1.88.34A1.7 1.7 0 0 0 11.71 4.73V4.65h3v.08a1.7 1.7 0 0 0 1.03 1.55 1.7 1.7 0 0 0 1.88-.34l.06-.06L19.8 8l-.06.06a1.7 1.7 0 0 0-.34 1.88 1.7 1.7 0 0 0 1.55 1.03h.08v3h-.08A1.7 1.7 0 0 0 19.4 15z"/>',
      bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/>',
      theme:'<circle cx="12" cy="12" r="8.6" fill="#f8fafc" stroke="currentColor"/><path d="M12 3.4a8.6 8.6 0 0 0 0 17.2z" fill="#111827" stroke="currentColor"/><path d="M12 4v16" stroke="#64748b" stroke-width=".8"/>',
      language:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c3 3 4 6 4 9s-1 6-4 9c-3-3-4-6-4-9s1-6 4-9"/>',
      login:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'
    };
    return `<svg class="vq43-icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.main}</svg>`;
  }

  function createExtensionDom() {
    if (!$('#vq43-drawer')) {
      document.body.insertAdjacentHTML('beforeend', `
        <aside id="vq43-drawer" class="vq43-side-rail" aria-hidden="false">
          <div class="vq43-rail-head">
            <button id="vq43-menu-button" type="button" title="메뉴 펼치기" aria-controls="vq43-drawer" aria-expanded="false">${menuIconSvg()}<span>Menu</span></button>
            <div class="vq43-rail-brand"><strong>VisionQC</strong><img src="./assets/toptec-logo.png" alt="TOPTEC"><small>WEB v${VERSION} · AGENT v${EXPECTED_AGENT_VERSION}</small></div>
          </div>
          <nav class="vq43-nav">
            ${navItem('main', 'main', '메인', 'Cell · Position · Tool NG율')}
            ${navItem('analysis', 'analysis', '분석', 'Tool별 Score 세부 분석')}
            ${navItem('simulation', 'simulation', '시뮬레이션', 'VPDL · Neuro-R Runtime')}
            ${navItem('classification', 'classification', '분류', '이미지 분류')}
            ${navItem('settings', 'settings', '설정', 'Input · 실제 NG 경로')}
            ${navItem('history', 'history', '검사 이력', 'SQLite · 날짜별 NG율 · 이미지')}
          </nav>
          <div class="vq43-rail-bottom" aria-label="향후 기능">
            <button type="button" class="vq43-rail-placeholder vq43-notification-item" data-vq-action="notifications-open" title="오류·경고 알림"><span class="vq43-rail-icon">${railIconSvg('bell')}<i id="vq43-notification-count" class="vq43-notification-count" hidden>0</i></span><b>알림</b></button>
            <button type="button" class="vq43-rail-placeholder vq43-theme-toggle" data-vq-action="theme-toggle" aria-pressed="${state.theme === 'light'}" title="${state.theme === 'light' ? '다크 모드로 전환' : '화이트 모드로 전환'}"><span class="vq43-rail-icon">${railIconSvg('theme')}</span><b data-vq-theme-label>${state.theme === 'light' ? '다크 모드' : '화이트 모드'}</b></button>
            <button type="button" class="vq43-rail-placeholder" title="언어 전환은 현재 사용할 수 없습니다." data-vq-unavailable disabled><span class="vq43-rail-icon">${railIconSvg('language')}</span><b>언어</b></button>
            <button type="button" class="vq43-rail-placeholder" title="로그인은 현재 사용할 수 없습니다." data-vq-unavailable disabled><span class="vq43-rail-icon">${railIconSvg('login')}</span><b>로그인</b></button>
            <div class="vq43-rail-version" title="VisionQC Web ${VERSION} · Local Agent ${EXPECTED_AGENT_VERSION}"><span>v${VERSION}</span><b>Web v${VERSION} · Agent v${EXPECTED_AGENT_VERSION}</b></div>
          </div>
        </aside>
        <section id="vq43-shell"><div id="vq43-page" class="vq43-page"></div></section>
        <div id="vq43-global-sim-progress" hidden><div><strong>Simulation</strong><span id="vq43-global-sim-current">준비 중</span></div><b id="vq43-global-sim-count">0 / 0</b><em id="vq43-global-sim-percent">0.00%</em><i><span id="vq43-global-sim-bar" style="width:0%"></span></i><button type="button" data-vq-action="simulation-open-page">시뮬레이션 보기</button></div>
        <div id="vq43-chart-modal"></div>
        <div id="vq43-modal"></div>
        <div id="vq43-toast"></div>
        <aside id="vq43-notification-panel" aria-label="알림 로그"><header><div><strong>알림 로그</strong><small>오류·경고 기록 · 열면 읽음 처리</small></div><div><button type="button" data-vq-notification-action="clear">전체 삭제</button><button type="button" data-vq-notification-action="close">×</button></div></header><div id="vq43-notification-list"></div></aside>
        <div id="vq43-param-tooltip" role="tooltip"></div>
      `);
    }

    const menuButton = $('#vq43-menu-button');
    const drawer = $('#vq43-drawer');
    if (menuButton) {
      menuButton.onclick = (event) => {
        event.preventDefault(); event.stopPropagation();
        toggleMenu(!state.menuOpen);
      };
    }
    $$('.vq43-nav-item', drawer || document).forEach((button) => {
      button.onclick = (event) => {
        event.preventDefault(); event.stopPropagation();
        if (button.dataset.vqAction === 'notifications-open') openNotificationCenter();
        else setPage(button.dataset.vqPage || 'classification');
      };
    });
    const notificationButton = $('[data-vq-action="notifications-open"]', drawer || document);
    if (notificationButton) notificationButton.onclick = (event) => { event.preventDefault(); event.stopPropagation(); openNotificationCenter(); };
    $('[data-vq-notification-action="close"]')?.addEventListener('click', closeNotificationCenter);
    $('[data-vq-notification-action="clear"]')?.addEventListener('click', clearNotifications);
    $$('.vq43-rail-placeholder:not([data-vq-action])', drawer || document).forEach((button) => {
      button.onclick = (event) => { event.preventDefault(); event.stopPropagation(); };
    });

    if (!window.__VISIONQC_V437_GLOBAL_EVENTS_BOUND__) {
      window.__VISIONQC_V437_GLOBAL_EVENTS_BOUND__ = true;
      document.body.addEventListener('click', handleDelegatedClick);
      document.addEventListener('click', () => { closeAnalysisDropdowns(); flushPendingAnalysisRender(); flushPendingLiveUiRender(); });
      document.addEventListener('pointerdown', (event) => {
        state.liveUiPointerActive = !!event.target?.closest?.('#vq43-page');
      }, true);
      const finishLiveUiPointer = () => {
        if (!state.liveUiPointerActive) return;
        state.liveUiPointerActive = false;
        setTimeout(flushPendingLiveUiRender, 0);
      };
      document.addEventListener('pointerup', finishLiveUiPointer, true);
      document.addEventListener('pointercancel', finishLiveUiPointer, true);
      window.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          if (state.notificationPanelOpen) closeNotificationCenter();
          else if ($('#vq43-modal')?.classList.contains('open')) closeModal();
          else if ($('#vq43-chart-modal')?.classList.contains('open')) closeChartModal();
          else if (state.menuOpen) toggleMenu(false);
        }
      });
      window.addEventListener('keydown', (event) => {
        const target = event.target;
        const isTyping = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
        if (isTyping || event.ctrlKey || event.metaKey || event.altKey) return;
        const modalOpen = $('#vq43-modal')?.classList.contains('open');
        if (modalOpen && ['ArrowLeft','ArrowUp','ArrowRight','ArrowDown'].includes(event.key)) {
          event.preventDefault();
          event.stopImmediatePropagation();
          changeModalImage(event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1);
          return;
        }
        const datePoint = target?.closest?.('.vq43-history-point');
        if (datePoint && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault(); event.stopImmediatePropagation(); runAction(datePoint); return;
        }
        if (state.page === 'classification') return;
        const classificationKeys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', ' ', 'Backspace'];
        if (classificationKeys.includes(event.key) || event.key.length === 1) {
          event.preventDefault(); event.stopImmediatePropagation();
        }
      }, true);
      window.addEventListener('visionqc:navigate', (event) => setPage(event.detail?.page || 'classification'));
    }
    toggleMenu(state.menuOpen);
    applyTheme();
    renderNotificationCenter();
  }

  function applyTheme() {
    const light = state.theme === 'light';
    document.body.classList.toggle('vq43-theme-light', light);
    document.body.dataset.vqTheme = light ? 'light' : 'dark';
    const button = $('[data-vq-action="theme-toggle"]');
    if (button) {
      button.setAttribute('aria-pressed', String(light));
      button.title = light ? '다크 모드로 전환' : '화이트 모드로 전환';
      const label = $('[data-vq-theme-label]', button);
      if (label) label.textContent = light ? '다크 모드' : '화이트 모드';
    }
  }

  function toggleTheme() {
    state.theme = state.theme === 'light' ? 'dark' : 'light';
    safeStorageSet(THEME_KEY, state.theme);
    applyTheme();
    showToast(state.theme === 'light' ? '화이트 모드로 변경했습니다.' : '다크 모드로 변경했습니다.');
  }

  function installInteractionGuards() {
    if (window.__VISIONQC_V437_INTERACTION_GUARDS__) return;
    window.__VISIONQC_V437_INTERACTION_GUARDS__ = true;

    // 기본 동작이나 event propagation은 건드리지 않는다. 외부 클릭이 Options의
    // 독립 scrollTop을 바꾸는 경우에만 pointerdown 직전 값을 되돌린다.
    let optionsTopBeforeOutsidePointer = null;
    document.addEventListener('pointerdown', (event) => {
      if (state.page !== 'simulation') return;
      const scroller = $('.vq43-sim-options-scroll');
      if (!scroller || event.target.closest?.('.vq43-sim-options-scroll')) return;
      optionsTopBeforeOutsidePointer = scroller.scrollTop;
      state.simulationOptionsScrollTop = scroller.scrollTop;
    }, true);
    const restoreAfterOutsidePointer = (event) => {
      if (state.page !== 'simulation' || event.target.closest?.('.vq43-sim-options-scroll')) return;
      const expected = optionsTopBeforeOutsidePointer ?? state.simulationOptionsScrollTop;
      requestAnimationFrame(() => {
        if (state.page !== 'simulation') return;
        const scroller = $('.vq43-sim-options-scroll');
        if (!scroller) return;
        if (Math.abs(scroller.scrollTop - expected) > 1) scroller.scrollTop = expected;
        state.simulationOptionsScrollTop = scroller.scrollTop;
      });
    };
    document.addEventListener('pointerup', restoreAfterOutsidePointer, true);
    document.addEventListener('click', restoreAfterOutsidePointer, true);
  }

  function navItem(page, icon, title, subtitle) {
    return `<button class="vq43-nav-item" data-vq-page="${page}" title="${escapeHtml(title)}"><span class="vq43-nav-icon">${railIconSvg(icon)}</span><span class="vq43-nav-copy"><strong>${title}</strong><small>${subtitle}</small></span><span class="vq43-arrow">›</span></button>`;
  }

  function toggleMenu(open) {
    state.menuOpen = Boolean(open);
    const button = $('#vq43-menu-button');
    const drawer = $('#vq43-drawer');
    button?.setAttribute('aria-expanded', String(state.menuOpen));
    if (button) button.title = state.menuOpen ? '메뉴 접기' : '메뉴 펼치기';
    drawer?.classList.toggle('open', state.menuOpen);
    document.body.classList.toggle('vq43-menu-expanded', state.menuOpen);
  }

  function setPage(page) {
    if (!['main', 'analysis', 'history', 'classification', 'simulation', 'settings'].includes(page)) page = 'classification';
    state.page = page;
    document.body.dataset.vqPage = page;
    safeStorageSet(PAGE_KEY, page);
    toggleMenu(false);

    const shell = $('#vq43-shell');
    const hostMain = $('#root > div > main');
    const hostHeader = $('#root > div > header');
    const extensionVisible = page !== 'classification';

    if (page === 'classification') {
      // 분류 화면은 React 원본 main을 명시적으로 복원합니다.
      // 이전 분석 화면에서 남은 display/visibility/pointer-events 상태에 의존하지 않습니다.
      if (shell) {
        shell.classList.remove('visible');
        shell.style.setProperty('display', 'none', 'important');
        shell.style.setProperty('pointer-events', 'none', 'important');
      }
      if (hostHeader) {
        hostHeader.style.setProperty('display', 'flex', 'important');
        hostHeader.style.setProperty('visibility', 'visible', 'important');
      }
      if (hostMain) {
        hostMain.style.setProperty('display', 'flex', 'important');
        hostMain.style.setProperty('visibility', 'visible', 'important');
        hostMain.style.setProperty('pointer-events', 'auto', 'important');
        hostMain.setAttribute('aria-hidden', 'false');
      }
    } else {
      if (hostHeader) {
        hostHeader.style.setProperty('display', 'none', 'important');
        hostHeader.style.setProperty('visibility', 'hidden', 'important');
      }
      if (hostMain) {
        hostMain.style.setProperty('display', 'none', 'important');
        hostMain.style.setProperty('visibility', 'hidden', 'important');
        hostMain.style.setProperty('pointer-events', 'none', 'important');
        hostMain.setAttribute('aria-hidden', 'true');
      }
      if (shell) {
        shell.classList.add('visible');
        shell.style.setProperty('display', 'block', 'important');
        shell.style.setProperty('pointer-events', 'auto', 'important');
        shell.style.zIndex = '1000000';
      }
      renderCurrentPage();
    }

    $$('.vq43-nav-item').forEach((item) => item.classList.toggle('active', item.dataset.vqPage === page));
    updateGlobalSimulationProgress();
  }

export {
  addNotification,
  applyTheme,
  createExtensionDom,
  installInteractionGuards,
  railIconSvg,
  setPage,
  showToast,
  toggleMenu,
  toggleTheme
};
