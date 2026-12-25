'use strict';

var i18n = window.hwpT;

// 팝업이 열리는 순간 hwpxReportMd가 있으면 사이드패널로 자동 전환
if (chrome.sidePanel) {
  chrome.storage.local.get('hwpxReportMd', function (data) {
    if (!data || !data.hwpxReportMd) return;
    chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
      var tabId = tabs && tabs[0] && tabs[0].id;
      if (!tabId) return;
      chrome.sidePanel.setOptions(
        { tabId: tabId, path: 'sidepanel/sidepanel.html', enabled: true },
        function () {
          if (chrome.runtime.lastError) return;
          chrome.sidePanel.open({ tabId: tabId }, function () {
            void chrome.runtime.lastError;
            window.close();
          });
        }
      );
    });
  });
}

/* 팝업: 수동 LaTeX 입력 → hwip.dshs.dev API → 출력 → 복사. */
(function () {
  var input = document.getElementById('input');
  var output = document.getElementById('output');
  var copyBtn = document.getElementById('copyBtn');
  var siteLinkBtn = document.getElementById('siteLinkBtn');
  var settingsBtn = document.getElementById('settingsBtn');
  var backBtn = document.getElementById('backBtn');
  var mainView = document.getElementById('mainView');
  var settingsView = document.getElementById('settingsView');
  var toggleFormulaCopy = document.getElementById('toggleFormulaCopy');
  var toggleWindowsNativeCopy = document.getElementById('toggleWindowsNativeCopy');
  var toggleHwpxReport = document.getElementById('toggleHwpxReport');
  var langSelect = document.getElementById('langSelect');
  var companionStatus = document.getElementById('companionStatus');
  var companionStatusText = document.getElementById('companionStatusText');
  var companionDownload = document.getElementById('companionDownload');
  var companionNote = document.getElementById('companionNote');
  var companionNoteText = document.getElementById('companionNoteText');
  function setCompanionNote(key) {
    if (!companionNote || !companionNoteText) return;
    companionNote.hidden = !key;
    companionNoteText.textContent = key ? i18n(key) : '';
    var link = companionNote.querySelector('a');
    if (link) link.hidden = key !== 'companionNotFound';
  }
  var COMPANION_ORIGIN = 'http://127.0.0.1:38473/*';
  var isWindows = /win/i.test((navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '');
  if (!isWindows) {
    // Windows 전용 기능이라 다른 OS에서는 상태 줄과 설정 줄을 숨긴다.
    if (companionStatus) companionStatus.hidden = true;
    var companionRow = toggleWindowsNativeCopy && toggleWindowsNativeCopy.closest('.row');
    if (companionRow) companionRow.hidden = true;
  }

  function refreshCompanionStatus() {
    if (!isWindows || !chrome.runtime || !companionStatus || !companionStatusText) return;
    chrome.storage.sync.get({ windowsNativeCopy: false }, function (values) {
      if (companionDownload) companionDownload.hidden = true;
      // 꺼져 있으면 알릴 것이 없으므로 상태 줄을 숨긴다.
      companionStatus.hidden = !values.windowsNativeCopy;
      if (!values.windowsNativeCopy) return;
      companionStatusText.textContent = i18n('companionChecking');
      chrome.runtime.sendMessage({ type: 'get-hwip-companion-state' }, function (state) {
        var connected = !chrome.runtime.lastError && state && state.available;
        companionStatusText.textContent = i18n(connected ? 'companionConnected' : 'companionNotConnected');
        if (companionDownload) companionDownload.hidden = !!connected;
      });
    });
  }

  chrome.runtime.onMessage.addListener(function (message) {
    if (message && message.type === 'hwip-companion-state') refreshCompanionStatus();
  });

  refreshCompanionStatus();

  function openSite() { chrome.tabs.create({ url: 'https://hwip.dshs.dev/' }); }
  siteLinkBtn.addEventListener('click', openSite);

  var API_URL = 'https://hwip.dshs.dev/api/convert';
  var debounceTimer = null;

  function copyText(text, onSuccess) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(onSuccess, legacy);
    } else {
      legacy();
    }
    function legacy() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        if (document.execCommand('copy') && onSuccess) onSuccess();
      } catch (e) { /* noop */ }
      document.body.removeChild(ta);
    }
  }

  function render() {
    var latex = input.value.trim();
    if (!latex) { output.textContent = ''; return; }
    output.textContent = i18n('converting');
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(function() {
      fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ latex: latex })
      })
      .then(function(r) { return r.json(); })
      .then(function(data) { output.textContent = data.result || ''; })
      .catch(function() { output.textContent = i18n('convertFailedNetwork'); });
    }, 300);
  }

  input.addEventListener('input', render);

  copyBtn.addEventListener('click', function () {
    copyText(output.textContent, function () {
      copyBtn.textContent = i18n('copied');
      copyBtn.classList.add('copied');
      setTimeout(function () {
        copyBtn.textContent = i18n('copy');
        copyBtn.classList.remove('copied');
      }, 1200);
    });
  });

  render();
  input.focus();

  // ── 설정 뷰 전환 ───────────────────────────────────────────────
  var STORAGE_DEFAULTS = { windowsNativeCopy: false, autoFormulaCopy: true, autoHwpxReport: true, uiLang: 'auto' };

  function showSettings() {
    mainView.hidden = true;
    settingsView.hidden = false;
    if (typeof chrome !== 'undefined' && chrome.storage) {
      chrome.storage.sync.get(STORAGE_DEFAULTS, function (s) {
        toggleFormulaCopy.checked = !!s.autoFormulaCopy;
        toggleWindowsNativeCopy.checked = s.windowsNativeCopy === true;
        toggleHwpxReport.checked = !!s.autoHwpxReport;
        langSelect.value = s.uiLang;
      });
    }
  }

  function showMain() {
    settingsView.hidden = true;
    mainView.hidden = false;
    input.focus();
  }

  if (settingsBtn) settingsBtn.addEventListener('click', showSettings);
  if (backBtn) backBtn.addEventListener('click', showMain);

  if (toggleFormulaCopy) {
    toggleFormulaCopy.addEventListener('change', function () {
      if (typeof chrome !== 'undefined' && chrome.storage) {
        chrome.storage.sync.set({ autoFormulaCopy: toggleFormulaCopy.checked });
      }
    });
  }
  if (toggleWindowsNativeCopy) {
    toggleWindowsNativeCopy.addEventListener('change', function () {
      if (toggleWindowsNativeCopy.checked) {
        chrome.permissions.request({ origins: [COMPANION_ORIGIN] }, function (granted) {
          if (chrome.runtime.lastError || !granted) {
            toggleWindowsNativeCopy.checked = false;
            chrome.storage.sync.set({ windowsNativeCopy: false }, refreshCompanionStatus);
            return;
          }
          // 보조 프로그램이 응답할 때만 켠다. 없으면 권한을 반납하고 내려받기 링크를 보여 준다.
          toggleWindowsNativeCopy.disabled = true;
          setCompanionNote('companionChecking');
          chrome.runtime.sendMessage({ type: 'probe-hwip-companion' }, function (res) {
            toggleWindowsNativeCopy.disabled = false;
            if (!chrome.runtime.lastError && res && res.available) {
              setCompanionNote(null);
              chrome.storage.sync.set({ windowsNativeCopy: true }, refreshCompanionStatus);
              return;
            }
            toggleWindowsNativeCopy.checked = false;
            setCompanionNote('companionNotFound');
            chrome.storage.sync.set({ windowsNativeCopy: false }, function () {
              chrome.permissions.remove({ origins: [COMPANION_ORIGIN] }, refreshCompanionStatus);
            });
          });
        });
        return;
      }
      chrome.storage.sync.set({ windowsNativeCopy: false }, function () {
        chrome.permissions.remove({ origins: [COMPANION_ORIGIN] }, refreshCompanionStatus);
      });
    });
  }
  if (toggleHwpxReport) {
    toggleHwpxReport.addEventListener('change', function () {
      if (typeof chrome !== 'undefined' && chrome.storage) {
        chrome.storage.sync.set({ autoHwpxReport: toggleHwpxReport.checked });
      }
    });
  }

  // 언어 변경: 저장 후 팝업을 다시 불러와 모든 문구(동적 상태 문구 포함)를 새 언어로 그린다.
  // 다시 열렸을 때 설정 화면에 머물도록 해시로 표시한다.
  if (langSelect) {
    langSelect.addEventListener('change', function () {
      chrome.storage.sync.set({ uiLang: langSelect.value }, function () {
        location.hash = 'settings';
        location.reload();
      });
    });
  }
  if (location.hash === '#settings') showSettings();

  // ── 이 사이트에서 사용 스위치 ──────────────────────────────────
  // 켜기: 자동 지원 사이트는 끈 목록(offSites)에서 빼고, 그 외에는 사이트 권한도 요청한다.
  //       권한 창이 뜨면 팝업이 닫힐 수 있어 주입은 background(permissions.onAdded)가 맡는다.
  // 끄기: offSites 에 넣는다. content/site-switch.js 가 새로고침 없이 바로 반영한다.
  var siteRow = document.getElementById('siteRow');
  var siteToggle = document.getElementById('siteToggle');
  var pageNote = document.getElementById('pageNote');
  var pageNoteText = document.getElementById('pageNoteText');
  var pageNoteLink = document.getElementById('pageNoteLink');

  if (typeof chrome === 'undefined' || !chrome.tabs || !chrome.scripting) {
    siteRow.hidden = true;
    return;
  }

  var matches = ((chrome.runtime.getManifest().content_scripts || [])[0] || {}).matches || [];

  function matchToRegex(pattern) {
    var m = pattern.match(/^(\*|https?|file):\/\/([^\/]*)(\/.*)$/);
    if (!m) return null;
    var scheme = m[1] === '*' ? 'https?' : m[1];
    var host = m[2]
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/^\*\\\./, '([^/]+\\.)?')
      .replace(/\*/g, '[^/]*');
    var path = m[3]
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*');
    return new RegExp('^' + scheme + '://' + host + path);
  }

  // 'auto' 자동 지원 / 'web' / 'file' / 'pdf' 뷰어 안이라 접근 불가 / 'blocked' 브라우저가 막은 페이지
  function classify(url) {
    if (/\.pdf($|[?#])/i.test(url)) return 'pdf';
    if (/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/.test(url)) return 'blocked';
    if (/^https?:\/\//.test(url)) {
      return matches.some(function (p) { var re = matchToRegex(p); return re && re.test(url); }) ? 'auto' : 'web';
    }
    return /^file:\/\//.test(url) ? 'file' : 'blocked';
  }

  function showNote(key, linkKey, onClick) {
    pageNote.hidden = !key;
    pageNoteText.textContent = key ? i18n(key) : '';
    pageNoteLink.hidden = !linkKey;
    pageNoteLink.textContent = linkKey ? i18n(linkKey) : '';
    pageNoteLink.onclick = onClick || null;
  }

  function probeInjected(tabId) {
    return chrome.scripting.executeScript({
      target: { tabId: tabId },
      func: function () { return !!window.__hwpFormulaCopyInjected; }
    }).then(function (r) { return !!(r && r[0] && r[0].result); }, function () { return false; });
  }

  function setOff(key, off, cb) {
    chrome.storage.sync.get({ offSites: [] }, function (s) {
      var list = s.offSites.filter(function (k) { return k !== key; });
      if (off) list.push(key);
      chrome.storage.sync.set({ offSites: list }, cb);
    });
  }

  chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
    var tab = tabs && tabs[0];
    var url = (tab && tab.url) || '';
    var kind = classify(url);

    if (kind === 'pdf' || kind === 'blocked') {
      siteRow.hidden = true;
      if (kind === 'pdf') showNote('notePdf', 'openSite', openSite);
      else showNote('noteBlocked');
      return;
    }

    var parsed = new URL(url);
    var key = parsed.hostname || 'file'; // content/site-switch.js 와 같은 규칙
    var origin = kind === 'file' ? 'file:///*' : parsed.protocol + '//' + parsed.hostname + '/*';

    chrome.storage.sync.get({ offSites: [] }, function (s) {
      var off = s.offSites.indexOf(key) !== -1;
      if (kind === 'auto') { siteToggle.checked = !off; siteToggle.disabled = false; return; }
      probeInjected(tab.id).then(function (injected) {
        siteToggle.checked = injected && !off;
        siteToggle.disabled = false;
      });
    });

    function requestSite() {
      chrome.permissions.request({ origins: [origin] }, function (granted) {
        if (chrome.runtime.lastError || !granted) {
          siteToggle.checked = false;
          showNote('permDenied');
          return;
        }
        var tries = 0;
        (function poll() {
          probeInjected(tab.id).then(function (ok) {
            if (ok) return;
            if (++tries < 8) setTimeout(poll, 150);
            else showNote('permGrantedReload');
          });
        })();
      });
    }

    siteToggle.addEventListener('change', function () {
      showNote(null);
      if (!siteToggle.checked) { setOff(key, true); return; }
      setOff(key, false);
      if (kind === 'auto') return;
      if (kind === 'web') { requestSite(); return; }
      chrome.extension.isAllowedFileSchemeAccess(function (ok) {
        if (ok) { requestSite(); return; }
        siteToggle.checked = false;
        showNote('fileAccessNeeded', 'openSettingsPage', function () {
          chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id });
        });
      });
    });
  });
})();
