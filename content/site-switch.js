'use strict';
/*
 * 사이트별 켜기/끄기 (팝업 맨 위 스위치)
 *
 * chrome.storage.sync 의 offSites(호스트 이름 배열)에 있으면 <html data-hwip-off> 를 단다.
 * content.css 가 이 표시를 보고 버튼을 숨기고, companion-mode.js 는 복사 처리를 건너뛴다.
 * 표시만 바꾸므로 새로고침 없이 바로 적용된다.
 */
(function () {
  if (window.__hwipSiteSwitchInjected) return;
  window.__hwipSiteSwitchInjected = true;

  // iframe 안에서도 주소창의 사이트를 기준으로 한다. popup.js 의 siteKey 와 같은 규칙.
  var origins = location.ancestorOrigins;
  var top = origins && origins.length ? origins[origins.length - 1] : location.href;
  var key;
  try { key = new URL(top).hostname || 'file'; } catch (e) { key = 'file'; }

  function apply(list) {
    document.documentElement.toggleAttribute('data-hwip-off', (list || []).indexOf(key) !== -1);
  }
  chrome.storage.sync.get({ offSites: [] }, function (s) { apply(s && s.offSites); });
  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area === 'sync' && changes.offSites) apply(changes.offSites.newValue);
  });
})();
