// PiP Video — Manifest V3
// Значок, Alt+P или ПКМ по видео → Picture-in-Picture.

const workerTr=(en,ru,uk)=>{const l=(cachedPrefs.language!=="auto"?cachedPrefs.language:chrome.i18n.getUILanguage()).slice(0,2);return l==="ru"?ru:l==="uk"?uk:en;};
const CONTEXT_MENU_ID = "pip-this-video";
const BADGE_COLOR = "#0B57D0";
const BADGE_TEXT_COLOR = "#FFFFFF";
const DEFAULT_PREFS = {language:"auto",opacity:100,volume:5,seek:5,hide:true,preview:true,accent:"#ff9800",iconColor:"#ffffff",scale:100,animations:true,remember:true,keys:true,profiles:{}};
let cachedPrefs = {...DEFAULT_PREFS};
chrome.storage.local.get(DEFAULT_PREFS).then(p => { cachedPrefs = {...DEFAULT_PREFS,...p}; }).catch(console.warn);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  for (const key of Object.keys(DEFAULT_PREFS)) if (key in changes) cachedPrefs[key] = changes[key].newValue ?? DEFAULT_PREFS[key];
  if (changes.language) ensureContextMenu();
});

const MESSAGES = () => ({
 activation: workerTr('PiP: user activation required','PiP: требуется нажатие','PiP: потрібне натискання'),
 opened: workerTr('PiP opened','PiP включён','PiP увімкнено'),
 closed: workerTr('PiP closed','PiP выключен','PiP вимкнено'),
 error: workerTr('PiP unavailable','PiP недоступен','PiP недоступний'),
 'not-found': workerTr('No playable video','Видео не найдено','Відео не знайдено'),
 unsupported: workerTr('PiP unsupported','PiP не поддерживается','PiP не підтримується'),
 restricted: workerTr('Restricted browser page','Системная страница браузера','Системна сторінка браузера')
});

function isRestrictedUrl(url = "") {
  if (!url) return false;

  return /^(chrome|chrome-extension|edge|about|devtools|view-source|chrome-search|edge-search|opera|brave|moz-extension):/i.test(url) ||
    /^https?:\/\/chrome\.google\.com\/webstore/i.test(url) ||
    /^https?:\/\/chromewebstore\.google\.com/i.test(url) ||
    /^https?:\/\/microsoftedge\.microsoft\.com\/addons/i.test(url);
}

async function setActionState(tabId, status) {
  const title = MESSAGES()[status] || "PiP-Button";
  const showBadge = status === "opened";
  const failed = !["opened", "closed"].includes(status);

  await Promise.all([
    chrome.action.setTitle({ tabId, title }),
    chrome.action.setBadgeText({ tabId, text: showBadge ? "PiP" : failed ? "!" : "" }),
    showBadge
      ? chrome.action.setBadgeBackgroundColor({ tabId, color: BADGE_COLOR })
      : Promise.resolve()
  ]);
}

async function ensureContextMenu() {
  try {
    await chrome.contextMenus.removeAll();
    await chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: workerTr("Picture-in-Picture","Картинка в картинке","Картинка в картинці"),
      contexts: ["video"]
    });
  } catch (error) {
    console.warn("PiP context menu setup failed:", error);
  }
}

async function initActionBadgeDefaults() {
  try {
    await chrome.action.setBadgeBackgroundColor({ color: BADGE_COLOR });
    if (chrome.action.setBadgeTextColor) {
      await chrome.action.setBadgeTextColor({ color: BADGE_TEXT_COLOR });
    }
  } catch (_error) {
    // Старые сборки без setBadgeTextColor.
  }
}

function pagePipController(options) {
  const action = options?.action || "toggle";
  const srcUrl = options?.srcUrl || "";
  const prefs = {...options?.prefs, opacity:100, volume:5, seek:5, hide:true, preview:true, accent:'#ff9800', iconColor:'#fff', scale:100, animations:true};
  const lang = (prefs.language && prefs.language !== 'auto' ? prefs.language : navigator.language || 'en').slice(0,2);
  const tr=(en,ru,uk)=>lang==='ru'?ru:lang==='uk'?uk:en;
  const TOAST_ID = "__pip_video_toast__";

  const showToast = (text) => {
    try {
      let toast = document.getElementById(TOAST_ID);
      if (!toast) {
        toast = document.createElement("div");
        toast.id = TOAST_ID;
        toast.setAttribute("role", "status");
        Object.assign(toast.style, {
          position: "fixed",
          zIndex: "2147483647",
          right: "16px",
          bottom: "16px",
          maxWidth: "min(320px, calc(100vw - 32px))",
          padding: "10px 14px",
          borderRadius: "10px",
          background: "rgba(20, 20, 20, 0.92)",
          color: "#fff",
          fontFamily: "system-ui, sans-serif",
          fontSize: "13px",
          lineHeight: "1.35",
          boxShadow: "0 8px 24px rgba(0,0,0,.28)",
          opacity: "0",
          transform: "translateY(8px)",
          transition: "opacity .18s ease, transform .18s ease",
          pointerEvents: "none"
        });
        (document.body || document.documentElement).appendChild(toast);
      }

      toast.textContent = text;
      requestAnimationFrame(() => {
        toast.style.opacity = "1";
        toast.style.transform = "translateY(0)";
      });

      clearTimeout(toast.__pipHideTimer);
      toast.__pipHideTimer = setTimeout(() => {
        toast.style.opacity = "0";
        toast.style.transform = "translateY(8px)";
        setTimeout(() => toast.remove(), 220);
      }, 1800);
    } catch (_error) {
      // XML/PDF и т.п.
    }
  };

  const collectVideos = (root, out = []) => {
    out.push(...root.querySelectorAll("video"));
    for (const element of root.querySelectorAll("*")) {
      if (element.shadowRoot) {
        collectVideos(element.shadowRoot, out);
      }
    }
    return out;
  };

  const unlockPiP = (video) => {
    video.removeAttribute("disablepictureinpicture");
    try {
      video.disablePictureInPicture = false;
    } catch (_error) {}
  };

  const notifyLeft = () => {
    try {
      chrome.runtime.sendMessage({ type: "pip-left" }, () => {
        void chrome.runtime.lastError;
      });
    } catch (_error) {}
  };

  const normalizeUrl = (value) => {
    if (!value) return "";
    try {
      return decodeURIComponent(String(value)).split("#")[0];
    } catch (_error) {
      return String(value).split("#")[0];
    }
  };

  const urlsMatch = (left, right) => {
    if (!left || !right) return false;
    if (left === right) return true;

    const a = normalizeUrl(left);
    const b = normalizeUrl(right);
    if (!a || !b) return false;
    if (a === b) return true;

    const stripQuery = (value) => value.split("?")[0];
    if (stripQuery(a) === stripQuery(b)) return true;

    return a.endsWith(b) || b.endsWith(a);
  };

  const videoMatchesSrc = (video, targetSrc) => {
    if (!targetSrc) return false;
    if (urlsMatch(video.currentSrc, targetSrc) || urlsMatch(video.src, targetSrc)) {
      return true;
    }
    if (urlsMatch(video.getAttribute("src"), targetSrc)) {
      return true;
    }
    return [...video.querySelectorAll("source")].some((source) =>
      urlsMatch(source.src, targetSrc) || urlsMatch(source.getAttribute("src"), targetSrc)
    );
  };

  // === 3. Улучшенное ранжирование ===
  const rankVideos = (videos) => {
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;

    return videos
      .map((video) => {
        const rect = video.getBoundingClientRect();
        const style = getComputedStyle(video);
        const visible =
          rect.width >= 40 &&
          rect.height >= 40 &&
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          Number(style.opacity) > 0;

        const intersectionWidth = Math.max(
          0,
          Math.min(rect.right, viewportWidth) - Math.max(rect.left, 0)
        );
        const intersectionHeight = Math.max(
          0,
          Math.min(rect.bottom, viewportHeight) - Math.max(rect.top, 0)
        );
        const viewportArea = intersectionWidth * intersectionHeight;
        const area = Math.max(0, rect.width) * Math.max(0, rect.height);
        const playing = !video.paused && !video.ended && video.readyState >= 2;
        const hasAudio = !video.muted && video.volume > 0;
        const hovered = video.matches(":hover");

        return {
          video,
          visible,
          hovered,
          playing,
          hasAudio,
          area,
          viewportArea,
          ready: video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA,
          hasFrames: video.videoWidth > 0 && video.videoHeight > 0
        };
      })
      .filter((item) =>
        item.ready && item.hasFrames
      )
      .sort((a, b) =>
        Number(b.visible && b.viewportArea > 0) - Number(a.visible && a.viewportArea > 0) ||
        Number(b.playing) - Number(a.playing) ||
        b.viewportArea - a.viewportArea ||
        Number(b.hovered) - Number(a.hovered) ||
        Number(b.hasAudio) - Number(a.hasAudio) ||
        b.area - a.area
      );
  };

  const openAdvanced = async (video) => {
    const api = window.documentPictureInPicture;
    if (!api || window !== window.top) return false;
    const parent = video.parentNode;
    if (!parent) return false;
    const marker = document.createComment('PiP video position');
    const originalStyle = video.getAttribute('style');
    const originalControls = video.controls;
    const ratio = video.videoWidth / video.videoHeight || 16/9;
    let saved={}; const storeKey='pip-button-51'; try{saved=JSON.parse(localStorage.getItem(storeKey)||'{}');}catch{}
    const win = await api.requestWindow({width: prefs.remember!==false && saved.width || 480, height: prefs.remember!==false && saved.height || Math.max(180, Math.round(480 / ratio)), disallowReturnToOpener: true});
    let restored = false;
    const restore = () => {
      if (restored) return;
      restored = true;
      if (marker.parentNode) marker.replaceWith(video);
      else if (video.parentNode === parent) { /* already in place */ }
      else if (parent.isConnected) parent.append(video);
      else document.body?.append(video);
      if (originalStyle === null) video.removeAttribute('style'); else video.setAttribute('style', originalStyle);
      video.controls = originalControls;
      for (const event of events) video.removeEventListener(event, sync);
      notifyLeft();
    };
    const events = ['timeupdate','durationchange','play','pause','volumechange','ratechange','loadedmetadata'];
    let sync = () => {};
    win.addEventListener('pagehide', restore, {once:true});
    try {
      const d = win.document;
      if(prefs.remember!==false){if(Number.isFinite(saved.volume))video.volume=Math.max(0,Math.min(1,saved.volume));if(saved.rate>=.25&&saved.rate<=4)video.playbackRate=saved.rate;}
      win.addEventListener('pagehide',()=>{if(prefs.remember!==false)try{localStorage.setItem(storeKey,JSON.stringify({width:win.innerWidth,height:win.innerHeight,volume:video.volume,rate:video.playbackRate}));}catch{}},{once:true});
      d.title = '';
      d.body.style.cssText = 'margin:0;background:#000;color:white;font:12px Arial,sans-serif;overflow:hidden';
      const style = d.createElement('style');
      style.textContent = `*{box-sizing:border-box} #stage{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:#000} #panel{position:absolute;inset:auto 0 0;z-index:2;padding:8px 10px 5px;background:transparent;transition:opacity .22s;opacity:1} #panel.hidden{opacity:0;pointer-events:none} .bar{display:flex;align-items:center;gap:3px;height:34px} button{border:0;background:transparent;color:white;cursor:pointer;padding:5px;display:grid;place-items:center;flex-shrink:0;border-radius:5px} button:hover{background:transparent;filter:brightness(.8)} button svg{width:22px;height:22px;fill:currentColor;filter:drop-shadow(0 1px 2px #000) drop-shadow(0 0 2px #0008)} button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid white} input[type=range]{appearance:none;min-width:0;height:4px;margin:8px 0;cursor:pointer;background:linear-gradient(to right,var(--fill,var(--accent,#ff9800)) var(--pct,0%),#ffffff55 var(--pct,0%));border-radius:4px;box-shadow:0 1px 3px #0009} input[type=range]::-webkit-slider-thumb{appearance:none;width:11px;height:11px;border-radius:50%;background:var(--fill,var(--accent,#ff9800))} #seek{width:100%;display:block} #volume{--fill:#fff;width:0;opacity:0;transition:width .18s,opacity .18s} .sound{display:flex;align-items:center;gap:4px} .sound:hover #volume,.sound:focus-within #volume{width:55px;opacity:1} #time{white-space:nowrap;font-variant-numeric:tabular-nums;font-size:11px;text-shadow:0 1px 3px #000,0 0 3px #000} .spacer{flex:1} select{background:transparent;color:white;text-shadow:0 1px 3px #000;border:0;border-radius:4px;max-width:58px;font-size:11px;padding:4px} select option{background:#222;color:white} #stage.idle{cursor:none} #feedback{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);font-size:24px;font-weight:600;color:white;text-shadow:0 1px 5px black,0 0 8px black;pointer-events:none;z-index:3;opacity:0;transition:opacity .15s} #feedback.show{opacity:1} #seek{height:3px} #panel{padding:4px 6px 2px} .bar{height:30px} @media(max-width:330px){#back,#forward{display:none}.bar{gap:0}#panel{padding-inline:5px}button{padding:3px}.sound:hover #volume,.sound:focus-within #volume{width:34px}}`;
      style.textContent += `#preview{position:absolute;bottom:100%;width:min(160px,85vw);text-align:center;pointer-events:none;opacity:0;transition:opacity .12s;z-index:4;text-shadow:0 1px 4px black} #preview.visible{opacity:1} #preview video{width:100%;max-height:90px;object-fit:contain;border:1px solid var(--accent);border-radius:8px;background:black;display:block} #preview video[hidden],#quality[hidden]{display:none} #preview span{display:block;padding:3px} #quality{max-width:78px} @media(max-width:330px){#time{font-size:9px} #rate{max-width:40px}}`;
      d.documentElement.style.setProperty('--accent',prefs.accent);
      style.textContent += `#extra{position:absolute;right:6px;bottom:42px;z-index:5;width:min(260px,95vw);max-height:75vh;overflow:auto;background:rgba(0,0,0,.78);border-radius:8px;padding:9px;color:white} #extra[hidden]{display:none} #extra label{display:flex;justify-content:space-between;align-items:center;gap:8px;margin:7px 0} #extra input[type=range]{width:100px} #extra select{max-width:120px} #extra button{display:inline-block;border:0;margin:2px} #extra button:hover{background:#ffffff18} #extra .toggle{width:36px;height:20px;border-radius:12px;background:#666;position:relative;padding:0;flex:none} #extra .toggle::after{content:"";position:absolute;left:3px;top:3px;width:14px;height:14px;border-radius:50%;background:white;transition:transform .15s} #extra .toggle[aria-checked=true]{background:var(--accent)} #extra .toggle[aria-checked=true]::after{transform:translateX(16px)} #extra .segment{display:block;width:100%;text-align:left} #extra button:disabled{opacity:.45;cursor:default} #buffer{position:absolute;left:6px;right:6px;top:12px;height:3px;pointer-events:none;opacity:.55} #seek{position:relative;z-index:1} .bar button{color:var(--icons,#fff)} .bar button svg{width:var(--size,22px);height:var(--size,22px)} `;
      d.documentElement.style.setProperty('--icons',prefs.iconColor||'#fff');d.documentElement.style.setProperty('--size',22*(prefs.scale||100)/100+'px');if(prefs.animations===false)style.textContent+='*{transition:none!important}';
      style.textContent += `#extra{width:min(270px,calc(100vw - 12px));max-height:calc(100vh - 48px);padding:0;overflow:hidden;display:flex;flex-direction:column;background:rgba(20,20,20,.88);backdrop-filter:blur(16px);border-radius:12px;box-shadow:0 5px 24px #0007;font-size:12px;overscroll-behavior:contain} #extra[hidden],#extra [hidden]{display:none!important} #extra .menu-head{display:flex;align-items:center;gap:8px;padding:7px 10px;border-bottom:1px solid #ffffff18;min-height:30px;flex:none;font-weight:600} #extra .menu-head button{font-size:23px;line-height:16px;width:24px;padding:0} #extra .menu-body{min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-width:none;padding:4px 6px;overscroll-behavior:contain} #extra .menu-body::-webkit-scrollbar{display:none} #extra .menu-page{min-width:0} #extra label{margin:0;padding:6px 5px;min-height:29px;gap:5px;overflow-wrap:anywhere} #extra select{max-width:46%;min-width:0;text-overflow:ellipsis;font-size:11px} #extra button:not(.toggle){margin:0;padding:6px 5px;text-align:left;white-space:normal;overflow-wrap:anywhere;max-width:100%;font:inherit} #extra .nav{display:grid!important;grid-template-columns:20px minmax(0,1fr) 12px;align-items:center;gap:6px;width:100%;min-height:30px} #extra .menu-symbol{font-size:17px;color:var(--accent)} #extra .segment{font-size:11px} #extra .menu-page>button:not(.toggle){border-radius:6px} #extra .menu-page>button:hover{background:#ffffff12} #extra .menu-page>button:focus-visible{outline-offset:-2px} @media(max-height:180px){#extra .menu-head{min-height:24px;padding:3px 8px} #extra label,#extra .nav{min-height:24px;padding-block:3px}}`;
      style.textContent += `[hidden]{display:none!important}.bar{gap:1px;flex-wrap:nowrap} .bar button{padding:2px;min-width:0}.bar button svg{width:20px;height:20px}.bar select{min-width:0;flex-shrink:1}.spacer{min-width:0} @media(max-width:390px){#time{display:none}.bar button svg{width:17px;height:17px}.sound:hover #volume,.sound:focus-within #volume{width:30px}} @media(max-width:250px){.bar button svg{width:14px;height:14px}.bar select{max-width:42px;padding:1px}.sound:hover #volume,.sound:focus-within #volume{width:20px}}`;
      style.textContent += `#panel{padding:4px 7px 5px;container-type:inline-size}.bar{display:flex;justify-content:center;gap:clamp(0px,1vw,5px);height:auto;min-height:30px;flex-wrap:wrap}.bar .clock{display:block!important;flex:0 0 auto;white-space:nowrap;font-variant-numeric:tabular-nums;font-size:clamp(9px,2.8vw,12px);line-height:1.2;border:1px solid var(--accent);border-radius:6px;padding:3px 5px;text-shadow:0 1px 3px black;box-shadow:0 0 4px #0008}.bar #time{margin-right:auto}.bar #duration{margin-left:auto}.bar button svg{width:clamp(14px,5vw,23px);height:clamp(14px,5vw,23px)}.bar select{max-width:65px;padding:2px;font-size:11px}.sound{position:relative;gap:0}.sound #volume{position:absolute;bottom:100%;left:50%;transform:translateX(-50%);width:72px!important;opacity:0;visibility:hidden;margin:0 0 5px;transition:opacity .15s}.sound:hover #volume,.sound:focus-within #volume{opacity:1;visibility:visible}.sound::before{content:'';position:absolute;bottom:100%;left:-25px;right:-25px;height:12px}#timeline{position:relative;height:16px;display:flex;align-items:center}#timeline #buffer{inset:auto 0;height:3px}#timeline #seek{margin:0;width:100%;height:3px;background:linear-gradient(to right,var(--accent) var(--pct,0%),transparent var(--pct,0%));box-shadow:0 1px 2px #0008}#timeline{background:linear-gradient(#ffffff55,#ffffff55) center/100% 3px no-repeat}@media(max-width:280px){.bar{gap:0}.bar .clock{padding:2px 3px}.bar select{font-size:10px;max-width:45px}.bar button{padding:1px}}`;
      d.head.append(style);
      const stage = d.createElement('div'); stage.id='stage';
      const panel = d.createElement('div'); panel.id='panel';
      const icons={play:'M8 5v14l11-7z',pause:'M6 5h4v14H6z M14 5h4v14h-4z',sound:'M3 9v6h4l5 4V5L7 9z M14 8v2a3 3 0 010 4v2a5 5 0 000-8z M14 4v2a7 7 0 010 12v2a9 9 0 000-16z',mute:'M3 9v6h4l5 4V5L7 9z M15 9l2 2 2-2 1 1-2 2 2 2-1 1-2-2-2 2-1-1 2-2-2-2z',back:'M11 5v14L2 12z M21 5v14l-9-7z',forward:'M3 5v14l9-7z M13 5v14l9-7z',close:'M3 4h18v16H3z M5 6v12h14V6z M11 11h7v6h-7z'};
      const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="${icons[name]}"/></svg>`;
      panel.innerHTML = `<input id="seek" aria-label="${tr("Seek","\u041f\u0435\u0440\u0435\u043c\u043e\u0442\u043a\u0430","\u041f\u0435\u0440\u0435\u043c\u043e\u0442\u0443\u0432\u0430\u043d\u043d\u044f")}" type="range" min="0" max="1000" value="0"><div class="bar"><button id="play" aria-label="${tr("Playback","\u0412\u043e\u0441\u043f\u0440\u043e\u0438\u0437\u0432\u0435\u0434\u0435\u043d\u0438\u0435","\u0412\u0456\u0434\u0442\u0432\u043e\u0440\u0435\u043d\u043d\u044f")}">${icon('play')}</button><button id="back" title="${tr("Back","\u041d\u0430\u0437\u0430\u0434","\u041d\u0430\u0437\u0430\u0434")}" aria-label="${tr("Back","\u041d\u0430\u0437\u0430\u0434","\u041d\u0430\u0437\u0430\u0434")}">${icon('back')}</button><button id="forward" title="${tr("Forward","\u0412\u043f\u0435\u0440\u0451\u0434","\u0423\u043f\u0435\u0440\u0435\u0434")}" aria-label="${tr("Forward","\u0412\u043f\u0435\u0440\u0451\u0434","\u0423\u043f\u0435\u0440\u0435\u0434")}">${icon('forward')}</button><div class="sound"><button id="mute" aria-label="${tr("Sound","\u0417\u0432\u0443\u043a","\u0417\u0432\u0443\u043a")}">${icon('sound')}</button><input id="volume" aria-label="${tr("Volume","\u0413\u0440\u043e\u043c\u043a\u043e\u0441\u0442\u044c","\u0413\u0443\u0447\u043d\u0456\u0441\u0442\u044c")}" type="range" min="0" max="1" step="0.01"></div><select id="rate" aria-label="${tr("Speed","\u0421\u043a\u043e\u0440\u043e\u0441\u0442\u044c","\u0428\u0432\u0438\u0434\u043a\u0456\u0441\u0442\u044c")}"><option>0.25</option><option>0.5</option><option>0.75</option><option selected>1</option><option>1.25</option><option>1.5</option><option>2</option><option>2.5</option><option>3</option><option>4</option></select><select id="quality" aria-label="${tr("Quality","\u041a\u0430\u0447\u0435\u0441\u0442\u0432\u043e","\u042f\u043a\u0456\u0441\u0442\u044c")}" hidden></select><button id="close" title="${tr("Return video","\u0412\u0435\u0440\u043d\u0443\u0442\u044c \u0432\u0438\u0434\u0435\u043e","\u041f\u043e\u0432\u0435\u0440\u043d\u0443\u0442\u0438 \u0432\u0456\u0434\u0435\u043e")}" aria-label="${tr("Return video","\u0412\u0435\u0440\u043d\u0443\u0442\u044c \u0432\u0438\u0434\u0435\u043e","\u041f\u043e\u0432\u0435\u0440\u043d\u0443\u0442\u0438 \u0432\u0456\u0434\u0435\u043e")}">${icon('close')}</button></div>`;
      const buffer=d.createElement('div');buffer.id='buffer';panel.prepend(buffer);
      const feedback=d.createElement("div"); feedback.id="feedback"; feedback.setAttribute("role","status"); d.body.append(stage,panel,feedback);
      const el = id => d.getElementById(id);
      const time = n => Number.isFinite(n) ? (n>=3600?Math.floor(n/3600)+':':'')+String(Math.floor(n/60)%60).padStart(2,'0')+':'+String(Math.floor(n%60)).padStart(2,'0') : tr('LIVE','ЭФИР','НАЖИВО');
      let hideTimer; const reveal=()=>{panel.classList.remove('hidden');stage.classList.remove('idle');win.clearTimeout(hideTimer);hideTimer=win.setTimeout(()=>{if(!video.paused&&!panel.matches(':hover')&&!panel.querySelector('select:focus')){panel.classList.add('hidden');stage.classList.add('idle');}},3000);};
      d.addEventListener('pointermove',reveal);d.addEventListener('pointerdown',reveal);d.addEventListener('keydown',reveal);d.documentElement.addEventListener('pointerleave',()=>{if(!video.paused){panel.classList.add('hidden');stage.classList.add('idle');}});video.addEventListener('pause',reveal);video.addEventListener('play',reveal);win.addEventListener('pagehide',()=>{win.clearTimeout(hideTimer);video.removeEventListener('pause',reveal);video.removeEventListener('play',reveal);},{once:true});
      sync = () => {el('play').innerHTML=icon(video.paused?'play':'pause');el('play').title=video.paused?tr("Play","Воспроизвести","Відтворити"):tr("Pause","Пауза","Пауза");el('mute').innerHTML=icon(video.muted||!video.volume?'mute':'sound');el('volume').value=video.muted?0:video.volume;el('volume').title=Math.round(Number(el('volume').value)*100)+'%';el('volume').style.setProperty('--pct',Number(el('volume').value)*100+'%');el('rate').value=String(video.playbackRate);el('seek').disabled=!Number.isFinite(video.duration)||video.duration<=0;el('seek').value=el('seek').disabled?0:1000*video.currentTime/video.duration;el('seek').style.setProperty('--pct',Number(el('seek').value)/10+'%');el('time').textContent=time(video.currentTime);el('duration').textContent=time(video.duration);};
      const play = () => video.paused ? video.play().catch(console.warn) : video.pause();
      const seek = delta => {if(Number.isFinite(video.duration)) video.currentTime=Math.max(0,Math.min(video.duration,video.currentTime+delta));};
      el('play').onclick=play;let clickTimer;stage.onclick=()=>{win.clearTimeout(clickTimer);clickTimer=win.setTimeout(play,250);};stage.ondblclick=e=>{win.clearTimeout(clickTimer);const r=stage.getBoundingClientRect();seek((e.clientX<r.left+r.width/2?-1:1)*prefs.seek);};win.addEventListener('pagehide',()=>win.clearTimeout(clickTimer),{once:true});el('back').onclick=()=>seek(-prefs.seek);el('forward').onclick=()=>seek(prefs.seek);el('mute').onclick=()=>{video.muted=!video.muted;};
      el('volume').oninput=()=>{video.volume=Number(el('volume').value);video.muted=false;sync();};
      el('seek').oninput=()=>{if(Number.isFinite(video.duration))video.currentTime=Number(el('seek').value)*video.duration/1000;sync();};
      el('rate').onchange=()=>{video.playbackRate=Number(el('rate').value);el('rate').blur();};el('close').onclick=()=>win.close();
      panel.style.background = 'transparent';
      // Independent preview decoder; never seek or capture the main video.
      const preview=d.createElement('div'); preview.id='preview';
      const thumb=d.createElement('video'); thumb.muted=true; thumb.preload='metadata'; thumb.hidden=true;
      const stamp=d.createElement('span'); preview.append(thumb,stamp); panel.append(preview);
      let previewTimer, wanted=0, previewSrc='', hovering=false;
      const decode=()=>{if(!hovering)return; const src=video.currentSrc;
        if(!/^https?:/i.test(src)||video.mediaKeys||video.srcObject){thumb.hidden=true;return;}
        if(src!==previewSrc){previewSrc=src;thumb.hidden=true;thumb.src=src;return;}
        if(thumb.readyState>=1&&!thumb.seeking){try{thumb.currentTime=Math.min(wanted,Number.isFinite(thumb.duration)?Math.max(0,thumb.duration-.05):wanted);}catch{thumb.hidden=true;}}
      };
      thumb.onloadedmetadata=decode;
      thumb.onseeked=()=>{if(!hovering)return;if(Math.abs(thumb.currentTime-wanted)>.75){decode();return;}thumb.hidden=false;};
      thumb.onerror=()=>{thumb.hidden=true;};
      el('seek').addEventListener('pointermove',e=>{if(!prefs.preview||!Number.isFinite(video.duration)||video.duration<=0)return;
        const r=el('seek').getBoundingClientRect(), p=panel.getBoundingClientRect();
        wanted=Math.max(0,Math.min(1,(e.clientX-r.left)/r.width))*video.duration;
        stamp.textContent=time(wanted);hovering=true;preview.classList.add('visible');
        preview.style.left=Math.max(0,Math.min(p.width-preview.offsetWidth,e.clientX-p.left-preview.offsetWidth/2))+'px';
        win.clearTimeout(previewTimer);previewTimer=win.setTimeout(decode,160);
      });
      el('seek').addEventListener('pointerleave',()=>{hovering=false;preview.classList.remove('visible');win.clearTimeout(previewTimer);});
      win.addEventListener('pagehide',()=>{hovering=false;win.clearTimeout(previewTimer);thumb.removeAttribute('src');thumb.load();},{once:true});
      // Quality choices only from explicitly labelled, playable alternative sources.
      const alternatives=[...video.querySelectorAll('source')].map(node=>({url:node.src,label:node.getAttribute('data-quality')||node.getAttribute('label')||node.getAttribute('res')||'',type:node.type})).filter(x=>x.url&&/^\d{3,4}p?(?:\s.*)?$/i.test(x.label)&&(!x.type||video.canPlayType(x.type)));
      const quality=el('quality');
      if(alternatives.length>1&&!video.mediaKeys&&!video.srcObject&&!video.currentSrc.startsWith('blob:')&&alternatives.some(x=>x.url===video.currentSrc)){
        quality.hidden=false; for(const x of alternatives){const o=d.createElement('option');o.value=x.url;o.textContent=x.label;quality.append(o);}quality.value=video.currentSrc;
        quality.onchange=()=>{const pos=video.currentTime,playing=!video.paused,rate=video.playbackRate,old=video.currentSrc;
          const cleanup=()=>{video.removeEventListener('loadedmetadata',loaded);video.removeEventListener('error',failed);};
          const loaded=()=>{cleanup();video.currentTime=Math.min(pos,video.duration||pos);video.playbackRate=rate;if(playing)video.play().catch(console.warn);};
          const failed=()=>{cleanup();quality.value=old;video.addEventListener('loadedmetadata',loaded,{once:true});video.src=old;};
          video.addEventListener('loadedmetadata',loaded,{once:true});video.addEventListener('error',failed,{once:true});video.src=quality.value;
        };
      }
      let feedbackTimer;
      const flash = text => {feedback.textContent=text;feedback.classList.add('show');win.clearTimeout(feedbackTimer);feedbackTimer=win.setTimeout(()=>feedback.classList.remove('show'),850);};
      d.addEventListener('wheel',e=>{
        if(!e.deltaY || e.ctrlKey) return;
        if(e.target?.closest?.('select,#extra')) return;
        e.preventDefault();
        const direction=e.deltaY<0?1:-1;
        if(e.shiftKey || e.target?.closest?.('#seek')) {
          seek(direction*(e.shiftKey?30:prefs.seek)); flash(time(video.currentTime));
        } else {
          const current=video.muted?0:video.volume;
          video.volume=Math.max(0,Math.min(1,Math.round((current+direction*prefs.volume/100)*100)/100));
          video.muted=false; flash(Math.round(video.volume*100)+'%');
        }
        sync();reveal();
      },{passive:false});
      win.addEventListener('pagehide',()=>win.clearTimeout(feedbackTimer),{once:true});
      d.addEventListener('keydown',e=>{reveal();if(prefs.keys===false||e.target?.matches('input,select,button'))return;if(e.code==='Space'){e.preventDefault();play();}else if(e.key==='ArrowLeft')seek(-prefs.seek);else if(e.key==='ArrowRight')seek(prefs.seek);});

      let frameStep=1/30,lastMedia=null,frameId=null;
      const trackFrame=(_,meta)=>{if(lastMedia!==null){const dt=meta.mediaTime-lastMedia;if(dt>.008&&dt<.1)frameStep=dt;}lastMedia=meta.mediaTime;frameId=video.requestVideoFrameCallback(trackFrame);};if(video.requestVideoFrameCallback)frameId=video.requestVideoFrameCallback(trackFrame);
      const frame=dir=>{video.pause();seek(dir*frameStep);};
      const bar=panel.querySelector('.bar');
      const current=d.createElement('span');current.id='time';current.className='clock';bar.prepend(current);
      const duration=d.createElement('span');duration.id='duration';duration.className='clock';bar.append(duration);
      const timeline=d.createElement('div');timeline.id='timeline';timeline.append(buffer,el('seek'));panel.append(timeline);
      
      const add=(id,label,path,before,fn)=>{const b=d.createElement('button');b.id=id;b.title=label;b.setAttribute('aria-label',label);b.innerHTML=`<svg viewBox="0 0 24 24"><path d="${path}"/></svg>`;bar.insertBefore(b,before);b.onclick=fn;return b;};
      const sitePlayer=parent.closest?.('.html5-video-player');
      const siteControl=dir=>sitePlayer?.querySelector(dir<0?'.ytp-prev-button':'.ytp-next-button');
      const navigate=dir=>{const b=siteControl(dir);if(b&&!b.disabled&&b.getAttribute('aria-disabled')!=='true')b.click();};
      const prev=add('prev',tr('Previous video','Предыдущее видео','Попереднє відео'),'M5 5h3v14H5z M19 5L9 12l10 7z',el('play'),()=>navigate(-1));
      const next=add('next',tr('Next video','Следующее видео','Наступне відео'),'M19 5h-3v14h3z M5 5l10 7-10 7z',el('back'),()=>navigate(1));
      const fp=add('framePrev',tr('Previous frame','Предыдущий кадр','Попередній кадр'),'M4 5h2v14H4z M18 5L8 12l10 7z',el('back'),()=>frame(-1));
      const fn=add('frameNext',tr('Next frame','Следующий кадр','Наступний кадр'),'M20 5h-2v14h2z M6 5l10 7-10 7z',el('back'),()=>frame(1));
      el('back').remove();el('forward').remove();bar.insertBefore(fp,el('play'));bar.insertBefore(fn,next);
      const full=el('close');full.id='fullscreen';full.title=tr('Fullscreen','Полноэкранный режим','Повноекранний режим');full.setAttribute('aria-label',full.title);full.innerHTML='<svg viewBox="0 0 24 24"><path d="M3 3h7v2H5v5H3z M14 3h7v7h-2V5h-5z M3 14h2v5h5v2H3z M19 14h2v7h-7v-2h5z"/></svg>';
      full.onclick=async()=>{try{if(d.fullscreenElement)await d.exitFullscreen();else if(d.fullscreenEnabled)await d.documentElement.requestFullscreen();else throw Error();}catch{flash(tr('Fullscreen unavailable','Полноэкранный режим недоступен','Повноекранний режим недоступний'));}};
      const baseSync=sync;sync=()=>{baseSync();fp.hidden=fn.hidden=false;for(const [b,dir] of [[prev,-1],[next,1]]){const c=siteControl(dir);b.hidden=!c||c.disabled||c.getAttribute('aria-disabled')==='true';}const parts=[];if(Number.isFinite(video.duration)&&video.duration>0)for(let i=0;i<video.buffered.length;i++){const x=100*video.buffered.start(i)/video.duration,y=100*video.buffered.end(i)/video.duration;parts.push(`transparent ${x}%`, `#fff ${x}%`,`#fff ${y}%`,`transparent ${y}%`);}buffer.style.background=parts.length?`linear-gradient(to right,${parts.join(',')})`:'';};
      d.addEventListener('keydown',e=>{if(e.target?.matches('input,select,button'))return;if(e.key===',')frame(-1);if(e.key==='.')frame(1);});
      win.addEventListener('pagehide',()=>{if(frameId!==null)video.cancelVideoFrameCallback?.(frameId);},{once:true});
      const wasPlaying=!video.paused;
      parent.insertBefore(marker,video); stage.append(video); video.controls=false; video.style.cssText='width:100%;height:100%;object-fit:contain;display:block;margin:0';
      for(const event of events)video.addEventListener(event,sync);
      sync(); reveal(); if(wasPlaying)video.play().catch(console.warn);
      return true;
    } catch(error) {restore();win.close();throw error;}
  };

  const openVideo = async (video) => {
    if (action !== "classic") {
      try { if (await openAdvanced(video)) return {status:"opened"}; } catch(error) {console.warn("[PiP advanced]",error); if (!navigator.userActivation?.isActive) throw error;}
    }
    unlockPiP(video);
    await video.requestPictureInPicture();
    video.addEventListener("leavepictureinpicture", notifyLeft, { once: true });
    return { status: "opened" };
  };

  const exitPiP = async () => {
    if (!document.pictureInPictureElement) {
      return { status: "none" };
    }

    try {
      await document.exitPictureInPicture();
      showToast(tr("PiP closed","PiP выключен","PiP вимкнено"));
      return { status: "closed" };
    } catch (error) {
      return {
        status: "error",
        message: error?.message || tr("Could not close PiP","Не удалось закрыть PiP","Не вдалося закрити PiP")
      };
    }
  };

  // === 4. Классификация ошибок ===
  const classifyPipError = (error) => {
    const name = error?.name || "";

    switch (name) {
      case "NotAllowedError":
        return "activation";
      case "SecurityError":
        return "restricted";
      case "NotSupportedError":
        return "unsupported";
      case "InvalidStateError":
        return "not-found";
      default:
        return "error";
    }
  };

  const offerActivation = (preferredSrc) => {
    document.getElementById('__pip_activation_button__')?.remove();
    const button = document.createElement('button');
    button.id = '__pip_activation_button__';
    button.textContent = tr("Open PiP","Открыть PiP","Відкрити PiP");
    button.title = tr("Click to allow PiP","Нажмите для запуска PiP","Натисніть для запуску PiP");
    button.style.cssText = 'position:fixed!important;right:16px!important;bottom:16px!important;z-index:2147483647!important;background:#222!important;color:white!important;border:1px solid #ff9800!important;border-radius:8px!important;padding:12px 20px!important;font:14px Arial!important;cursor:pointer!important;';
    (document.body || document.documentElement).append(button);
    const timer = setTimeout(() => button.remove(), 15000);
    button.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); clearTimeout(timer); button.remove(); openBest(preferredSrc); }, {once:true});
    return {status:'activation',message:tr("Click Open PiP on the page","Нажмите «Открыть PiP» на странице","Натисніть «Відкрити PiP» на сторінці")};
  };
  const openBest = async (preferredSrc) => {
    if (!("pictureInPictureEnabled" in document) || !document.pictureInPictureEnabled) {
      showToast(tr("PiP unavailable on this page","PiP недоступен на этой странице","PiP недоступний на цій сторінці"));
      return { status: "unsupported" };
    }

    const videos = collectVideos(document);
    if (!videos.length) {
      showToast(tr("No video found","Видео для PiP не найдено","Відео для PiP не знайдено"));
      return { status: "not-found" };
    }

    let candidates = [];

    // === 2. Не подменяем цель молча ===
    if (preferredSrc) {
      candidates = rankVideos(
        videos.filter((video) => videoMatchesSrc(video, preferredSrc))
      );

      if (!candidates.length) {
        showToast(tr("Selected video no longer found","Выбранное видео больше не найдено","Вибране відео більше не знайдено"));
        return { status: "not-found" };
      }
    } else {
      candidates = rankVideos(videos);
    }

    if (!candidates.length) {
      showToast(tr("No video found","Видео для PiP не найдено","Відео для PiP не знайдено"));
      return { status: "not-found" };
    }

    if (navigator.userActivation && !navigator.userActivation.isActive && !document.pictureInPictureElement) return offerActivation(preferredSrc);
    let lastError = null;
    for (let index = 0; index < candidates.length; index += 1) {
      const video = candidates[index].video;

      if (document.pictureInPictureElement === video) {
        return exitPiP();
      }

      try {
        const result = await openVideo(video);
        showToast(tr("PiP opened","PiP включён","PiP увімкнено"));
        return result;
      } catch (error) {
        lastError = error;
        console.warn("[PiP]", error.name, error.message, {active: navigator.userActivation?.isActive});
        const message = String(error?.message || error || "");
        if (error?.name === "NotAllowedError") {
          break;
        }
      }
    }

    // === 4. Осмысленный статус ===
    const errorStatus = classifyPipError(lastError);

    if (errorStatus === "activation" || (lastError && navigator.userActivation && !navigator.userActivation.isActive)) return offerActivation(preferredSrc);
    showToast(tr("Could not open PiP","Не удалось открыть PiP","Не вдалося відкрити PiP"));

    return {
      status: errorStatus,
      message: tr("Could not open PiP","Не удалось открыть PiP","Не вдалося відкрити PiP")
    };
  };

  if (action !== "scan" && window.documentPictureInPicture?.window) {
    window.documentPictureInPicture.window.close(); return {status:"closed"};
  }
  if (action === "scan") {
    const best = rankVideos(collectVideos(document))[0];
    return {status: "scan", current: !!(document.pictureInPictureElement || window.documentPictureInPicture?.window), score: best ? (best.visible && best.viewportArea > 0 ? 1e12 : 0) + (best.playing ? 1e10 : 0) + best.viewportArea : -1};
  }
  if (action === "exit") {
    return exitPiP();
  }

  if (action === "open-src") {
    if (document.pictureInPictureElement) {
      const current = document.pictureInPictureElement;
      if (current instanceof HTMLVideoElement && videoMatchesSrc(current, srcUrl)) {
        return exitPiP();
      }
    }
    return openBest(srcUrl);
  }

  if (document.pictureInPictureElement) {
    return exitPiP();
  }
  return openBest("");
}

function pickStatus(results = []) {
  const statuses = results
    .map((item) => item.result?.status)
    .filter(Boolean);

  if (statuses.includes("closed") && statuses.includes("opened")) {
    return "conflict";
  }
  if (statuses.includes("opened")) return "opened";
  if (statuses.includes("closed")) return "closed";
  if (statuses.includes("error")) return "error";
  if (statuses.includes("activation")) return "activation";
  if (statuses.includes("restricted")) return "restricted";
  if (statuses.includes("unsupported")) return "unsupported";
  if (statuses.includes("not-found")) return "not-found";
  if (results.some((item) => item.error)) return "error";
  return "not-found";
}

// === 1. Только целевой фрейм, без allFrames по умолчанию ===
async function runInTab(tabId, action, srcUrl, frameIds) {
  const target = Number.isInteger(frameIds?.[0])
    ? { tabId, frameIds }
    : action === "scan" ? { tabId, allFrames: true } : { tabId };

  return chrome.scripting.executeScript({
    target,
    func: pagePipController,
    args: [{ action, srcUrl: srcUrl || "", prefs: {...cachedPrefs} }]
  });
}

const busy = new Set();
async function togglePiP(tab, mode = "toggle") {
  if (!tab?.id) return;

  if (isRestrictedUrl(tab.url || "")) {
    await setActionState(tab.id, "restricted");
    return;
  }

  if (busy.has(tab.id)) return;
  busy.add(tab.id);
  try {
    let results = await runInTab(tab.id, mode);
    if (pickStatus(results) === "not-found") {
      const frames = await runInTab(tab.id, "scan");
      const best = frames.filter(x => x.frameId !== 0 && (x.result?.current || x.result?.score >= 0)).sort((a,b) => Number(b.result.current)-Number(a.result.current) || b.result.score-a.result.score)[0];
      if (best) results = await runInTab(tab.id, mode, "", [best.frameId]);
    }
    console.info("[PiP] result", results);
    let status = pickStatus(results);

    if (status === "conflict") {
      await runInTab(tab.id, "exit");
      status = "closed";
    }

    await setActionState(tab.id, status);
    const detail = results.find(x => x.result?.message)?.result?.message;
    if (detail) await chrome.action.setTitle({tabId: tab.id, title: detail});
  } catch (error) {
    console.error("PiP extension error:", error);
    await chrome.action.setTitle({
      tabId: tab.id,
      title: MESSAGES().error
    });
    await chrome.action.setBadgeText({ tabId: tab.id, text: "!" });
  } finally { busy.delete(tab.id); }
}

async function openFromContextMenu(tab, info) {
  if (!tab?.id) return;

  if (isRestrictedUrl(tab.url || "")) {
    await setActionState(tab.id, "restricted");
    return;
  }

  try {
    const frameIds = Number.isInteger(info.frameId) ? [info.frameId] : undefined;
    const results = await runInTab(tab.id, "open-src", info.srcUrl || "", frameIds);
    await setActionState(tab.id, pickStatus(results));
  } catch (error) {
    console.error("PiP context menu error:", error);
    await setActionState(tab.id, "error");
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await initActionBadgeDefaults();
  await ensureContextMenu();
});

chrome.runtime.onStartup.addListener(async () => {
  await initActionBadgeDefaults();
  await ensureContextMenu();
});

// === 5. Убраны прямые вызовы внизу ===
// ensureContextMenu();
// initActionBadgeDefaults();

chrome.action.onClicked.addListener(togglePiP);

chrome.commands.onCommand.addListener(async (command, activeTab) => {
  if (!["toggle-pip", "classic-pip"].includes(command)) return;

  if (activeTab?.id) return togglePiP(activeTab, command === "classic-pip" ? "classic" : "toggle");
  const [tab] = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true
  });
  await togglePiP(tab, command === "classic-pip" ? "classic" : "toggle");
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID || !tab) return;
  await openFromContextMenu(tab, info);
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message?.type !== "pip-left" || sender.tab?.id == null) return;
  setActionState(sender.tab.id, "closed").catch(() => {});
});

chrome.tabs.onRemoved.addListener(tabId => busy.delete(tabId));