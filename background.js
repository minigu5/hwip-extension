'use strict';

importScripts('lib/companion-detection.js');

/*
 * background service worker
 *
 * "이 페이지에서 켜기"로 영구 호스트 권한을 부여받은 origin들을 동적 콘텐츠
 * 스크립트로 등록한다 — 새로고침/재방문해도 자동 주입되도록.
 *
 * 권한 다이얼로그 동안 popup이 포커스를 잃어 닫히면 popup의 콜백이 실행되지
 * 않는다. 그래서 권한 부여 직후의 모든 처리(동적 등록 + 즉시 주입)를 여기서
 * chrome.permissions.onAdded 로 받아 처리한다. 사용자는 다이얼로그에서
 * "허용"만 누르면 그 즉시 활성화가 끝난다.
 *
 * 강제 적용 사이트(동적 등록 대상)는 정적 content_scripts 보다 광범위하게
 * 동작한다 — allFrames(iframe 포함), matchOriginAsFallback(about:blank/srcdoc),
 * 그리고 content-forced.js 가 켜는 __hwpForceFullCompat 플래그로 content.js의
 * 셀렉터/추출 경로가 확장된다. 기본 정적 매칭 사이트의 동작은 그대로다.
 */

var SCRIPT_ID = 'hwp-force-on';
var INJECT_JS_FORCED = ['content/site-switch.js', 'content/i18n-content.js', 'content/content-forced.js', 'content/companion-mode.js', 'content/content.js', 'content/report-extract.js'];
var INJECT_CSS = ['content/content.css'];
var COMPANION_ALARM = 'hwip-companion-probe';
var COMPANION_ORIGIN = 'http://127.0.0.1:38473/*';
var COMPANION_HEALTH_URL = 'http://127.0.0.1:38473/health';
var COMPANION_FRAGMENT_URL = 'http://127.0.0.1:38473/v1/fragment/copy';
var companionEnabled = false;
var companionState = { enabled: false, available: false, checkedAt: 0 };
var companionCheck = null;

function companionMessage() {
  return { type: 'hwip-companion-state', enabled: companionState.enabled, available: companionState.available, checkedAt: companionState.checkedAt };
}
function broadcastCompanionState(tabId) {
  var message = companionMessage();
  if (tabId) {
    chrome.tabs.sendMessage(tabId, message, function () { void chrome.runtime.lastError; });
    return;
  }
  chrome.tabs.query({}, function (tabs) {
    if (chrome.runtime.lastError || !tabs) return;
    tabs.forEach(function (tab) {
      if (tab.id) chrome.tabs.sendMessage(tab.id, message, function () { void chrome.runtime.lastError; });
    });
  });
}
function setCompanionState(available) {
  companionState = { enabled: companionEnabled, available: !!available, checkedAt: Date.now() };
  broadcastCompanionState();
  return companionState;
}
function probeCompanion() {
  if (!companionEnabled) return Promise.resolve(companionState);
  if (companionCheck) return companionCheck;
  companionCheck = self.HwipCompanionDetection.probe(fetch, COMPANION_HEALTH_URL, 1200, 'cors')
    .then(setCompanionState)
    .then(function (state) { companionCheck = null; return state; });
  return companionCheck;
}
function applyCompanionEnabled(enabled) {
  companionEnabled = !!enabled;
  companionState = { enabled: companionEnabled, available: false, checkedAt: 0 };
  if (!companionEnabled) {
    chrome.alarms.clear(COMPANION_ALARM);
    broadcastCompanionState();
    return;
  }
  chrome.alarms.create(COMPANION_ALARM, { periodInMinutes: 0.5 });
  probeCompanion();
}
function applyCompanionEnabledIfPermitted(enabled) {
  if (!enabled) { applyCompanionEnabled(false); return; }
  chrome.permissions.contains({ origins: [COMPANION_ORIGIN] }, function (granted) {
    if (chrome.runtime.lastError || !granted) {
      applyCompanionEnabled(false);
      chrome.storage.sync.set({ windowsNativeCopy: false });
      return;
    }
    applyCompanionEnabled(true);
  });
}
chrome.storage.sync.get({ windowsNativeCopy: false }, function (values) {
  applyCompanionEnabledIfPermitted(values.windowsNativeCopy === true);
});
chrome.storage.onChanged.addListener(function (changes, areaName) {
  if (areaName === 'sync' && changes.windowsNativeCopy)
    applyCompanionEnabledIfPermitted(changes.windowsNativeCopy.newValue === true);
});
chrome.alarms.onAlarm.addListener(function (alarm) {
  if (alarm && alarm.name === COMPANION_ALARM && companionEnabled) probeCompanion();
});

function getStaticMatches() {
  try {
    var cs = chrome.runtime.getManifest().content_scripts || [];
    return cs[0] && cs[0].matches ? cs[0].matches.slice() : [];
  } catch (e) { return []; }
}

function syncDynamicScripts(cb) {
  var staticMatches = getStaticMatches();
  chrome.permissions.getAll(function (perms) {
    var origins = (perms && perms.origins ? perms.origins : []).filter(function (o) {
      // http/https/file 만 동적 등록 — <all_urls> 같은 와일드카드는 제외
      if (!/^(https?:\/\/|file:\/\/)/.test(o)) return false;
      return staticMatches.indexOf(o) === -1;                // 정적 매칭과 중복 제거
    });

    chrome.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] }, function (existing) {
      var hasExisting = existing && existing.length > 0;
      var done = function () { void chrome.runtime.lastError; if (cb) cb(); };

      if (origins.length === 0) {
        if (hasExisting) chrome.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] }, done);
        else done();
        return;
      }

      var spec = {
        id: SCRIPT_ID,
        matches: origins,
        js: INJECT_JS_FORCED,
        css: INJECT_CSS,
        runAt: 'document_idle',
        allFrames: true,                  // iframe 안의 수식도 변환 대상
        matchOriginAsFallback: true,      // about:blank/srcdoc iframe까지
        persistAcrossSessions: true
      };

      if (hasExisting) chrome.scripting.updateContentScripts([spec], done);
      else chrome.scripting.registerContentScripts([spec], done);
    });
  });
}

// origin 패턴(예: https://example.com/*)에 매칭되는 현재 탭들에 즉시 주입.
// 새로고침 없이 바로 활성화되게 한다.
function injectIntoMatchingTabs(originPattern) {
  if (!originPattern || !/^(https?:\/\/|file:\/\/)/.test(originPattern)) return;
  chrome.tabs.query({ url: originPattern }, function (tabs) {
    if (chrome.runtime.lastError || !tabs) return;
    tabs.forEach(function (tab) {
      if (!tab.id) return;
      chrome.scripting.insertCSS({
        target: { tabId: tab.id, allFrames: true },
        files: INJECT_CSS
      }, function () {
        void chrome.runtime.lastError; // CSS 차단 페이지는 무시
        chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          files: INJECT_JS_FORCED
        }, function () { void chrome.runtime.lastError; });
      });
    });
  });
}

// service worker가 깨어날 때마다 한 번 동기화 (이벤트가 모두 놓친 경우 대비).
syncDynamicScripts();

chrome.runtime.onInstalled.addListener(function () { syncDynamicScripts(); });
chrome.runtime.onStartup.addListener(function () { syncDynamicScripts(); });

chrome.tabs.onUpdated.addListener(function (tabId, changeInfo) {
  if (changeInfo.status === 'complete' && companionEnabled) broadcastCompanionState(tabId);
});

chrome.tabs.onActivated.addListener(function (activeInfo) {
  chrome.storage.session.get('panelTabId', function (data) {
    var storedId = data && data.panelTabId;
    if (!chrome.sidePanel) return;
    if (chrome.sidePanel.close) {
      // Chrome 126+: window 레벨로 사이드패널 직접 닫기
      chrome.sidePanel.close({ windowId: activeInfo.windowId }, function () {
        void chrome.runtime.lastError;
        chrome.storage.session.remove('panelTabId');
      });
    } else if (storedId && activeInfo.tabId !== storedId) {
      // 구버전 fallback
      chrome.storage.session.remove('panelTabId');
      chrome.sidePanel.setOptions({ tabId: storedId, enabled: false }, function () {
        void chrome.runtime.lastError;
      });
    }
  });
});

chrome.permissions.onAdded.addListener(function (perms) {
  // 1) 다음 로드부터 자동 주입되도록 동적 등록 동기화
  syncDynamicScripts(function () {
    // 2) 새로 받은 origin들에 매칭되는 현재 활성 탭에는 즉시 주입
    (perms && perms.origins ? perms.origins : []).forEach(function (o) {
      injectIntoMatchingTabs(o);
    });
  });
});
chrome.permissions.onRemoved.addListener(function (perms) {
  syncDynamicScripts();
  if (perms && perms.origins && perms.origins.indexOf(COMPANION_ORIGIN) !== -1)
    chrome.storage.sync.set({ windowsNativeCopy: false });
});

chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
  if (msg && msg.type === 'get-hwip-companion-state') {
    sendResponse(companionState);
    return false;
  }
  // 켜기 전 확인용: 사용자가 루프백 권한을 허용한 직후 보조 프로그램이 실제로 응답하는지 본다.
  if (msg && msg.type === 'probe-hwip-companion') {
    self.HwipCompanionDetection.probe(fetch, COMPANION_HEALTH_URL, 1200, 'cors').then(function (available) {
      sendResponse({ available: available });
    });
    return true;
  }
  if (msg && msg.type === 'copy-hwip-fragment') {
    if (!companionEnabled) { sendResponse({ ok: false, error: 'disabled' }); return false; }
    var fragment = msg.fragment;
    if (!fragment || !Array.isArray(fragment.segments)) {
      sendResponse({ ok: false, error: 'invalid-fragment' });
      return false;
    }
    fetch(COMPANION_FRAGMENT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fragment),
      cache: 'no-store'
    }).then(function (response) {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.json();
    }).then(function (result) {
      setCompanionState(true);
      sendResponse({ ok: result && result.success !== false, result: result });
    }).catch(function (error) {
      setCompanionState(false);
      sendResponse({ ok: false, error: String(error && error.message || error) });
    });
    return true;
  }
  if (msg && msg.type === 'sync-scripts') {
    syncDynamicScripts(function () { sendResponse({ ok: true }); });
    return true;
  }
  // content script 가 설정 언어의 번역문을 요청 (확장 파일을 직접 fetch 할 수 없다).
  // chrome.i18n.getMessage 처럼 '$$' 는 '$' 로 푼다.
  if (msg && msg.type === 'get-messages' && (msg.lang === 'ko' || msg.lang === 'en')) {
    fetch(chrome.runtime.getURL('_locales/' + msg.lang + '/messages.json'))
      .then(function (res) { return res.json(); })
      .then(function (json) {
        var messages = {};
        Object.keys(json).forEach(function (k) {
          messages[k] = String(json[k].message).replace(/\$\$/g, '$');
        });
        sendResponse({ ok: true, messages: messages });
      })
      .catch(function () { sendResponse({ ok: false }); });
    return true;
  }
  // 사이드패널 로드 완료 → 대기 중인 md 전달
  if (msg && msg.type === 'sidepanel-ready') {
    chrome.storage.local.get('hwpxReportMd', function (data) {
      if (data && data.hwpxReportMd) {
        var pendingMd = data.hwpxReportMd;
        chrome.storage.local.remove('hwpxReportMd');
        sendResponse({ md: pendingMd });
      } else {
        sendResponse({});
      }
    });
    return true;
  }
  // 보고서 → HWPX 사이드패널 열기
  if (msg && msg.type === 'open-report-popup') {
    var tabId = sender && sender.tab && sender.tab.id;
    if (tabId && chrome.sidePanel) {
      chrome.storage.session.set({ panelTabId: tabId });
      chrome.sidePanel.setOptions({
        tabId: tabId,
        path: 'sidepanel/sidepanel.html',
        enabled: true
      }, function () {
        if (chrome.runtime.lastError) {
          console.error('[휩] setOptions 오류:', chrome.runtime.lastError.message);
          sendResponse({ ok: true });
          return;
        }
        chrome.sidePanel.open({ tabId: tabId }, function () {
          if (chrome.runtime.lastError) {
            console.error('[휩] sidePanel.open 오류:', chrome.runtime.lastError.message);
            // Fallback: 팝업 열기 (Chrome 127+에서 service worker 지원)
            if (chrome.action && chrome.action.openPopup) {
              chrome.tabs.get(tabId, function (tab) {
                if (!chrome.runtime.lastError && tab) {
                  chrome.action.openPopup({ windowId: tab.windowId }, function () {
                    void chrome.runtime.lastError;
                  });
                }
              });
            }
          }
          sendResponse({ ok: true });
        });
      });
    } else {
      console.warn('[휩] sidePanel API 없음 또는 tabId 없음', { tabId: tabId, hasSidePanel: !!chrome.sidePanel });
      sendResponse({ ok: true });
    }
    return true;
  }
  // content script(파일/사이트)가 자신의 raw 소스(예: .md 원문)를 읽어달라고 요청.
  // 컨텐츠 스크립트는 file:// 동일 출처 fetch가 막혀 있어 background를 거친다.
  // background는 호스트 권한이 있는 한 file/http(s) 모두 fetch 가능.
  if (msg && msg.type === 'fetch-text' && typeof msg.url === 'string') {
    fetch(msg.url, { credentials: 'omit' })
      .then(function (res) { return res.ok ? res.text() : Promise.reject(new Error('HTTP ' + res.status)); })
      .then(function (text) { sendResponse({ ok: true, text: text }); })
      .catch(function (err) { sendResponse({ ok: false, error: String(err && err.message || err) }); });
    return true; // 비동기 응답
  }
  return false;
});
