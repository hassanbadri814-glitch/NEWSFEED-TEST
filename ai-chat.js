/* ============================================================
   WAR DESK v1.22 — AI Chat Module
   - v1.22: AUTH_TOKEN verwijderd. Beveiliging loopt nu via
            Cloudflare Worker (Origin whitelist + rate limit).
   - v1.21: onMeta vangt meta.sources op
   - v1.20: Warmup uitgeschakeld
   - v1.19: getMilitaryEvents fallback verbeterd
   - v1.18: Voice input + Dagoverzicht
   - v1.17: Cache warming
   - v1.16: Retry met exponentiële backoff
   - v1.15: SSE streaming + stop-knop + JSON fallback
   ============================================================ */

(function(){
  "use strict";

  (function injectStreamCss(){
    if (document.getElementById("wd-ai-stream-css")) return;
    var style = document.createElement("style");
    style.id = "wd-ai-stream-css";
    style.textContent = [
      ".ai-cursor{display:inline-block;margin-left:2px;color:var(--amber,#e0a857);",
      "animation:wdBlink 1s steps(2,start) infinite;font-weight:400;font-size:.9em}",
      "@keyframes wdBlink{0%,50%{opacity:1}51%,100%{opacity:0}}",
      ".ai-send-btn.ai-stop-mode{background:#e57373!important;color:#fff!important}",
      ".ai-streaming .ai-msg-text{white-space:pre-wrap;word-break:break-word}",
      ".ai-voice-btn{width:36px;height:36px;flex-shrink:0;border:0;border-radius:50%;",
      "background:var(--bg-3,#1a2332);color:var(--ink-2,#8899aa);cursor:pointer;",
      "display:flex;align-items:center;justify-content:center;font-size:16px;",
      "transition:all .2s;margin-right:6px}",
      ".ai-voice-btn:hover{background:var(--bg-4,#243044);color:var(--ink-1,#fff)}",
      ".ai-voice-btn.recording{background:#e57373;color:#fff;",
      "animation:wdRecPulse 1.2s infinite}",
      "@keyframes wdRecPulse{0%,100%{box-shadow:0 0 0 0 rgba(229,115,115,.7)}",
      "50%{box-shadow:0 0 0 10px rgba(229,115,115,0)}}",
      ".ai-voice-btn.hidden{display:none}",
      ".ai-input-wrap.has-voice{padding-left:6px}",
      ".ai-day-btn{font-size:16px}",
      ".ai-day-btn.loading{opacity:.5;pointer-events:none}",
      ".ai-day-card{margin:0 12px 12px;padding:14px 16px;border-radius:14px;",
      "background:linear-gradient(135deg,rgba(224,168,87,.15),rgba(224,168,87,.05));",
      "border:1px solid rgba(224,168,87,.35);position:relative}",
      ".ai-day-card-head{display:flex;align-items:center;gap:8px;",
      "margin-bottom:8px;font-size:13px;font-weight:700;",
      "color:var(--amber,#e0a857);letter-spacing:.5px;text-transform:uppercase}",
      ".ai-day-card-date{font-size:11px;font-weight:500;opacity:.7;",
      "margin-left:auto;text-transform:none;letter-spacing:0}",
      ".ai-day-card-body{font-size:14px;line-height:1.5;color:var(--ink-1,#e0e0e0)}",
      ".ai-day-card-body p{margin:0 0 8px}",
      ".ai-day-card-body strong{color:var(--amber,#e0a857)}",
      ".ai-day-card-actions{display:flex;gap:8px;margin-top:10px}",
      ".ai-day-card-actions button{background:rgba(224,168,87,.2);",
      "border:0;color:var(--amber,#e0a857);padding:6px 12px;border-radius:8px;",
      "font-size:12px;font-weight:600;cursor:pointer}",
      ".ai-day-card-actions button:hover{background:rgba(224,168,87,.35)}",
      ".ai-day-card-loading{display:flex;gap:4px;padding:8px 0}",
      ".ai-day-card-loading span{width:8px;height:8px;border-radius:50%;",
      "background:var(--amber,#e0a857);animation:wdDayPulse 1.4s infinite}",
      ".ai-day-card-loading span:nth-child(2){animation-delay:.2s}",
      ".ai-day-card-loading span:nth-child(3){animation-delay:.4s}",
      "@keyframes wdDayPulse{0%,80%,100%{opacity:.3;transform:scale(.8)}",
      "40%{opacity:1;transform:scale(1)}}"
    ].join("");
    document.head.appendChild(style);
  })();

  var $ = function(id){ return document.getElementById(id); };
  var LOG = function(){ try{ wdLog.info.apply(null, ["[AI]"].concat(Array.prototype.slice.call(arguments))); }catch(e){} };
  LOG("v1.22 geladen (token-vrij, server-side beveiligd)");

  var IS_APEX = navigator.userAgent.includes(" WAR-DESK-APEX/1");
  var WORKER_URL = IS_APEX ? "https://wardesk-apex-preview.hassanbadri814.workers.dev/ai" : "https://newsfeed2.hassanbadri814.workers.dev/ai";
  var MAX_ARTICLES = 12;
  var MAX_MILITARY = 50;
  var STORAGE_KEY = "wardesk_ai_history_v1";
  var CACHE_KEY = "wardesk_ai_cache_v1";
  var STORAGE_MAX_MSGS = 40;
  var MIN_REQUEST_INTERVAL = 2000;
  var CACHE_MAX_AGE = 10 * 60 * 1000;
  var CACHE_MAX_ITEMS = 20;
  var STREAM_TIMEOUT_MS = 60000;

  var RETRY_MAX_ATTEMPTS = 3;
  var RETRY_BASE_DELAY_MS = 1000;
  var RETRY_JITTER_RATIO = 0.2;

  var WARMUP_START_DELAY_MS = 3000;
  var WARMUP_BETWEEN_DELAY_MS = 4000;
  var WARMUP_TIMEOUT_MS = 30000;
  var WARMUP_QUESTIONS = [
    "Wat is het belangrijkste nieuws vandaag?",
    "Geef een militaire overzicht",
    "Wat gebeurt er in Oekraïne?"
  ];

  var DAYOVERVIEW_CACHE_PREFIX = "__dayoverview__";
  var DAYOVERVIEW_RESET_HOUR = 6;
  var DAYOVERVIEW_MAX_CHARS = 1200;

  var AI = {
    initialized: false,
    sending: false,
    history: [],
    streaming: null,
    abortController: null
  };

  var warmupState = {
    scheduled: false,
    started: false,
    aborted: true,
    completed: [],
    currentAbort: null
  };

  var voiceState = {
    recognition: null,
    active: false,
    supported: false,
    originalInput: ""
  };

  var dayState = {
    cached: null,
    loading: false,
    requestAbort: null
  };

  var lastRequestTime = 0;
  var responseCache = {};

  function esc(s){
    return String(s == null ? "" : s).replace(/[&<>"']/g, function(c){
      return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];
    });
  }

  function safeUrl(url){
    if (!url) return "";
    var s = String(url).trim();
    if (/^(https?:)?\/\//i.test(s)) return esc(s);
    if (/^\/[^\/]/i.test(s)) return esc(s);
    return "";
  }

  function hashMessage(msg){
    var h = 0;
    var s = String(msg || "").toLowerCase().trim();
    for (var i = 0; i < s.length; i++){
      h = ((h << 5) - h) + s.charCodeAt(i);
      h |= 0;
    }
    return String(h);
  }

  function sleep(ms, signal){
    let timer;
    const wait = new Promise(resolve => { timer = setTimeout(resolve, ms); });
    return WDAIAccess.withAbort(wait, signal).finally(() => clearTimeout(timer));
  }

  function isAbortError(e){
    return e && (e.name === "AbortError" || /aborted/i.test(String(e.message || "")));
  }

  function isNonRetryableError(e){
    if (!e || !e.message) return false;
    if ([400, 401, 403, 404, 413, 429].includes(e._httpStatus)) return true;
    var m = String(e.message);
    if (/HTTP 40[0-4]/.test(m)) return true;
    if (/HTTP 413/.test(m)) return true;
    if (/HTTP 429/.test(m)) return true;
    if (/Unauthorized/i.test(m)) return true;
    return false;
  }

  function hasReceivedTokens(){
    return !!(AI.streaming && AI.streaming.text && AI.streaming.text.length > 0);
  }

  function loadCache(){
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return;
      var now = Date.now();
      Object.keys(parsed).forEach(function(k){
        if (parsed[k] && (now - parsed[k].t) < CACHE_MAX_AGE) {
          responseCache[k] = parsed[k];
        }
      });
    } catch(e){}
  }

  var cacheSaveTimer = null;
  function saveCache(){
    if (cacheSaveTimer) clearTimeout(cacheSaveTimer);
    cacheSaveTimer = setTimeout(function(){
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(responseCache));
      } catch(e){}
    }, 2000);
  }

  function cleanupCache(){
    var keys = Object.keys(responseCache);
    if (keys.length <= CACHE_MAX_ITEMS) return;
    keys.sort(function(a, b){ return responseCache[b].t - responseCache[a].t; });
    for (var i = CACHE_MAX_ITEMS; i < keys.length; i++){
      if (keys[i].indexOf(DAYOVERVIEW_CACHE_PREFIX) === 0) continue;
      delete responseCache[keys[i]];
    }
    saveCache();
  }

  async function buildArticleContext(question, limit, history){
    var items = window.State?.items || [];
    try { items = await window.NewsAPI?.contextItems?.() || items; } catch(e){}
    return WDAIContext.selectArticles(items, question, {
      limit: limit || MAX_ARTICLES,
      history: history || []
    });
  }

  var MILITARY_INTENT_KEYWORDS = {
    "militair": 1, "militaire": 1, "leger": 1, "troepen": 1, "strijdkrachten": 1,
    "oorlog": 1, "conflict": 1, "gevecht": 1, "gevechten": 1, "strijd": 1,
    "aanval": 1, "aanvallen": 1, "raketaanval": 1, "bombardement": 1,
    "aanslag": 1, "offensief": 1, "defensief": 1, "voortgang": 1,
    "drone": 1, "raket": 1, "raketten": 1, "luchtafweer": 1, "interceptie": 1,
    "hotspot": 1, "hotspots": 1, "frontlinie": 1, "escalatie": 1
  };

  var MILITARY_COUNTRIES = null;
  var MILITARY_COUNTRIES_FALLBACK = {
    "oekraïne": "Oekraïne", "oekraine": "Oekraïne", "ukraine": "Oekraïne", "kyiv": "Oekraïne", "kiev": "Oekraïne",
    "rusland": "Rusland", "russia": "Rusland", "moskou": "Rusland", "moscow": "Rusland",
    "iran": "Iran", "teheran": "Iran", "tehran": "Iran",
    "israël": "Israël", "israel": "Israël",
    "gaza": "Gaza", "rafah": "Gaza",
    "libanon": "Libanon", "lebanon": "Libanon", "beiroet": "Libanon",
    "syrië": "Syrië", "syria": "Syrië", "damascus": "Syrië",
    "irak": "Irak", "iraq": "Irak", "bagdad": "Irak",
    "jemen": "Jemen", "yemen": "Jemen", "houthi": "Jemen",
    "saudi": "Saudi-Arabië", "riyadh": "Saudi-Arabië",
    "qatar": "Qatar",
    "sudan": "Sudan", "khartoum": "Sudan", "darfur": "Sudan",
    "mali": "Mali", "burkina faso": "Burkina Faso", "niger": "Niger",
    "nigeria": "Nigeria", "somalia": "Somalië", "somalië": "Somalië",
    "ethiopië": "Ethiopië", "ethiopia": "Ethiopië", "tigray": "Ethiopië",
    "congo": "Congo", "mozambique": "Mozambique",
    "afghanistan": "Afghanistan", "kabul": "Afghanistan",
    "pakistan": "Pakistan", "kashmir": "Kashmir",
    "india": "India", "china": "China", "taiwan": "Taiwan",
    "noord-korea": "Noord-Korea", "north korea": "Noord-Korea",
    "myanmar": "Myanmar", "burma": "Myanmar",
    "krim": "Krim", "crimea": "Krim"
  };

  function getMilitaryCountries(){
    if (MILITARY_COUNTRIES) return MILITARY_COUNTRIES;
    try {
      if (window.MapAI && typeof window.MapAI.getCountries === "function") {
        var fromMap = window.MapAI.getCountries();
        if (fromMap && Object.keys(fromMap).length > 10) {
          MILITARY_COUNTRIES = fromMap;
          LOG("MILITARY_COUNTRIES uit MapAI: " + Object.keys(fromMap).length + " entries");
          return MILITARY_COUNTRIES;
        }
      }
    } catch(e){ LOG("MapAI.getCountries faalde:", e.message); }
    MILITARY_COUNTRIES = MILITARY_COUNTRIES_FALLBACK;
    LOG("MILITARY_COUNTRIES fallback: " + Object.keys(MILITARY_COUNTRIES).length + " entries");
    return MILITARY_COUNTRIES;
  }

  var SUBTYPE_TRIGGERS = {
    "aanval":     ["aanval", "aanvallen", "raketaanval", "bombardement", "aanslag", "luchtaanval", "drone-aanval"],
    "offensief":  ["offensief", "invasie", "opmars", "tegenoffensief"],
    "defensief":  ["defensief", "luchtafweer", "onderschept", "interceptie", "verdediging"],
    "voortgang":  ["voortgang", "veroverd", "heroverd", "frontlinie"],
    "actief":     ["actief", "oorlog", "conflict", "gevecht", "gevechten"]
  };

  function detectMilitaryIntent(question){
    var q = String(question || "").toLowerCase();
    var countries = getMilitaryCountries();
    var country = null;
    for (var key in countries) {
      if (q.indexOf(key) !== -1) { country = countries[key]; break; }
    }
    var subtype = null;
    for (var st in SUBTYPE_TRIGGERS) {
      var words = SUBTYPE_TRIGGERS[st];
      for (var i = 0; i < words.length; i++) {
        if (q.indexOf(words[i]) !== -1) { subtype = st; break; }
      }
      if (subtype) break;
    }
    var milScore = 0;
    var tokens = q.replace(/[^\w\sà-ÿ]/g, " ").split(/\s+/);
    for (var j = 0; j < tokens.length; j++) {
      if (MILITARY_INTENT_KEYWORDS[tokens[j]]) milScore++;
    }
    var actionScore = 0;
    if (q.indexOf("wat gebeurt") !== -1 || q.indexOf("wat is er") !== -1) actionScore++;
    if (q.indexOf("hoeveel") !== -1) actionScore++;
    if (q.indexOf("waar") !== -1) actionScore++;
    if (q.indexOf("toon") !== -1) actionScore++;
    if (q.indexOf("overzicht") !== -1) actionScore++;
    if (q.indexOf("samenvatting") !== -1) actionScore++;
    if (q.indexOf("vat ") !== -1) actionScore++;
    if (q.indexOf("vergelijk") !== -1) actionScore++;
    if (q.indexOf("waarom") !== -1) actionScore++;
    if (q.indexOf("trend") !== -1) actionScore++;

    var isMilitary = false;
    if ((country || subtype) && milScore >= 1) isMilitary = true;
    if (milScore >= 2 && actionScore >= 1) isMilitary = true;
    if (q.indexOf("hotspot") !== -1 || q.indexOf("hotspots") !== -1) isMilitary = true;
    if (q.indexOf("militaire") !== -1 || q.indexOf("militair") !== -1) isMilitary = true;

    return { isMilitary: isMilitary, country: country, subtype: subtype };
  }

  function getMilitaryEvents(){
    try {
      if (window.MAPAPI && window.MAPAPI.state) {
        var s = window.MAPAPI.state;
        if (Array.isArray(s.militaryEvents) && s.militaryEvents.length > 0) {
          var m1 = s.militaryEvents.filter(function(e){ return e && e.isMilitary; });
          if (m1.length) return m1;
        }
        if (Array.isArray(s.events) && s.events.length > 0) {
          var m2 = s.events.filter(function(e){ return e && e.isMilitary; });
          if (m2.length) return m2;
        }
      }
    } catch(e){}
    try {
      if (window.MapAI && typeof window.MapAI.getEventsSync === "function") {
        var events = window.MapAI.getEventsSync();
        if (Array.isArray(events) && events.length > 0) {
          var m3 = events.filter(function(e){ return e && e.isMilitary; });
          if (m3.length) {
            LOG("getMilitaryEvents: " + m3.length + " via MapAI.getEventsSync()");
            return m3;
          }
        }
      }
    } catch(e){ LOG("MapAI.getEventsSync faalde: " + e.message); }
    return [];
  }

  function buildMilitaryContext(question){
    var intent = detectMilitaryIntent(question);
    if (!intent.isMilitary) return null;
    var all = getMilitaryEvents();
    if (!all.length) return { intent: intent, events: [] };
    var filtered = all.slice();
    if (intent.country) {
      filtered = filtered.filter(function(e){ return e.country === intent.country; });
    }
    if (intent.subtype && intent.subtype !== "actief") {
      filtered = filtered.filter(function(e){ return e.subtype === intent.subtype; });
    }
    if (!filtered.length && (intent.country || intent.subtype)) {
      filtered = all.slice();
    }
    filtered.sort(function(a, b){
      return new Date(b.date).getTime() - new Date(a.date).getTime();
    });
    filtered = filtered.slice(0, MAX_MILITARY);
    return {
      intent: intent,
      events: filtered.map(function(e){
        return {
          country: e.country || "",
          region: e.region || "",
          subtype: e.subtype || "actief",
          title: (e.title || "").slice(0, 200),
          date: e.date,
          source: e.source || "",
          url: e.url || ""
        };
      })
    };
  }

  function renderStreamingMsg(){
    if (!AI.streaming) return "";
    var text = AI.streaming.text || "";
    var html = '<div class="ai-msg ai-msg-ai ai-streaming" data-streaming="1">';
    html += '<div class="ai-msg-label">AI</div>';
    if (!text.length) {
      html += '<div class="ai-typing"><span></span><span></span><span></span></div>';
    } else {
      html += '<div class="ai-msg-text">' + renderMarkdown(text) + '<span class="ai-cursor">▋</span></div>';
    }
    html += '</div>';
    return html;
  }

  var streamingFrame = null;

  function updateStreamingDom(text){
    var stream = AI.streaming;
    if (!stream) return;
    stream.text = text;
    if (streamingFrame !== null) return;

    streamingFrame = requestAnimationFrame(function(){
      streamingFrame = null;
      if (AI.streaming !== stream) return;
      var node = document.querySelector('[data-streaming="1"] .ai-msg-text');
      if (!node) { renderMessages(); return; }
      node.innerHTML = renderMarkdown(stream.text) + '<span class="ai-cursor">▋</span>';
      scrollToBottom();
    });
  }

  function updateApexStatus(){
    var request=$("apexRequestStatus"),mode=$("apexModeStatus");
    var follow=$("apexFollowContext"),followControl=$("apexFollowControl"),preview=$("apexFollowPreview");
    var previous=WDAIContext.previousQuestion(AI.history);
    var webEnabled=$("aiWebSearchControl")?.hidden===false && $("aiWebSearch")?.checked===true;
    if(followControl)followControl.hidden=!webEnabled||!previous||AI.sending;
    if(follow){
      follow.disabled=!webEnabled||!previous||AI.sending;
      if(follow.disabled)follow.checked=false;
    }
    if(preview){
      preview.textContent=follow?.checked?previous:"";
      preview.hidden=!follow?.checked;
    }
    if(request){
      request.textContent=AI.sending?"Onderzoek wordt verwerkt":"Geen actief onderzoek";
      request.dataset.state=AI.sending?"busy":"idle";
    }
    if(mode){
      var enabled=$("aiWebSearchControl")?.hidden===false && $("aiWebSearch")?.checked===true;
      mode.textContent=IS_APEX?"Internetonderzoek · APEX":enabled?"Internetonderzoek":"Nieuwscontext";
    }
  }

  function updateSendButtonState(){
    updateApexStatus();
    var sendBtn = $("aiSendBtn");
    if (!sendBtn) return;
    if (AI.sending) {
      sendBtn.classList.add("ai-stop-mode");
      sendBtn.textContent = "■";
      sendBtn.setAttribute("aria-label", "Stop generatie");
      sendBtn.disabled = false;
    } else {
      sendBtn.classList.remove("ai-stop-mode");
      sendBtn.textContent = "➤";
      sendBtn.setAttribute("aria-label", "Versturen");
      sendBtn.disabled = false;
    }
  }

  var visibleHistoryCount=WDAIHistory.PAGE_SIZE;
  function renderAnswerMeta(msg){
    if(msg?.role!=="ai"||msg.error||!Number.isFinite(msg.durationMs)||msg.durationMs<0)return "";
    const parts=[msg.delivery==="cache"?"Cache":"AI-aanvraag",(msg.durationMs/1000).toFixed(1)+" s"];
    if(typeof msg.provider==="string"&&msg.provider.trim())parts.push(msg.provider.slice(0,80));
    if(typeof msg.model==="string"&&msg.model.trim())parts.push(msg.model.slice(0,100));
    return '<div class="apex-answer-meta">'+parts.map(part=>'<span>'+esc(part)+'</span>').join("")+'</div>';
  }

  function renderMessages(preserveOlderScroll=false){
    var container = $("aiMessages");
    if (!container) return;

    var dayHtml = "";
    if (dayState.cached){
      dayHtml = renderDayCard(dayState.cached);
    } else if (dayState.loading){
      dayHtml = renderDayLoading();
    }

    if (!AI.history.length && !AI.streaming){
      container.innerHTML =
        dayHtml +
        '<div class="ai-welcome">' +
          '<div class="apex-kicker">ONDERZOEKSWERKRUIMTE</div>' +
          '<div class="ai-welcome-title">Wat wil je onderzoeken?</div>' +
          '<div class="ai-welcome-text">Vergelijk publieke bronnen, onderzoek historische context en beoordeel onzekere berichtgeving.</div>' +
          '<div class="ai-suggestions">' +
            '<button class="ai-sugg" data-q="Wat is het belangrijkste nieuws vandaag?"><strong>01 / Actualiteit</strong><span>Belangrijkste nieuws</span></button>' +
            '<button class="ai-sugg" data-q="Analyseer de historische achtergrond van internationale diplomatie"><strong>02 / Historie</strong><span>Historische context</span></button>' +
            '<button class="ai-sugg" data-q="Analyseer de economische gevolgen van sancties"><strong>03 / Economie</strong><span>Sancties en wereldhandel</span></button>' +
            '<button class="ai-sugg" data-q="Hoe kan ik tegenstrijdige publieke nieuwsbronnen kritisch beoordelen?"><strong>04 / Bronkritiek</strong><span>Bewijs en onzekerheid</span></button>' +
          '</div>' +
        '</div>';
      bindSuggestions();
      bindDayCardActions();
      updateSendButtonState();
      return;
    }

    var html = dayHtml;
    var previousHeight=container.scrollHeight, previousTop=container.scrollTop;
    var firstVisible=WDAIHistory.pageStart(AI.history,visibleHistoryCount);
    if(firstVisible>0)html+='<button type="button" class="apex-older-messages" id="apexOlderMessages">Toon eerdere berichten ('+firstVisible+')</button>';
    var lastAiIndex = -1;
    for (var i = AI.history.length - 1; i >= 0; i--){
      if (AI.history[i].role === "ai" && !AI.history[i].error){
        lastAiIndex = i;
        break;
      }
    }

    AI.history.slice(firstVisible).forEach(function(msg, offset){
      var idx=firstVisible+offset;
      var roleClass = msg.role === "user" ? "ai-msg-user" : "ai-msg-ai";
      var roleLabel = msg.role === "user" ? "Jij" : (msg.provider === "local-military" ? "⚔️ Militair" : "AI");
      html += '<div class="ai-msg ' + roleClass + '" data-idx="' + idx + '">';
      html += '<div class="ai-msg-label">' + roleLabel + '</div>';
      html += '<div class="ai-msg-text">' + renderMarkdown(msg.text) + '</div>';
      if (msg.role === "ai" && msg.sources && msg.sources.length){
        html += renderSources(msg.sources);
      }
      if (msg.role === "ai" && msg.research) html += renderResearch(msg.research);
      html += renderAnswerMeta(msg);
      if (msg.role === "ai" && !msg.error){
        html += '<div class="ai-msg-actions">';
        html += '<button class="ai-action-btn" data-action="copy" data-idx="' + idx + '" title="Kopieer">📋</button>';
        if (msg.research && Number.isSafeInteger(msg.researchedAt) && msg.sources?.length){
          html += '<button class="ai-action-btn" data-action="archive" data-idx="' + idx + '" title="Onderzoek bewaren" aria-label="Onderzoek bewaren">☆</button>';
        }
        if (idx === lastAiIndex && !AI.sending){
          html += '<button class="ai-action-btn" data-action="regenerate" data-idx="' + idx + '" title="Vraag opnieuw klaarzetten" aria-label="Vraag opnieuw klaarzetten">🔄</button>';
        }
        html += '</div>';
      }
      html += '</div>';
    });

    if (AI.streaming){
      html += renderStreamingMsg();
    } else if (AI.sending){
      html += '<div class="ai-msg ai-msg-ai ai-msg-loading">';
      html += '<div class="ai-msg-label">AI</div>';
      html += '<div class="ai-typing"><span></span><span></span><span></span></div>';
      html += '</div>';
    }

    container.innerHTML = html;
    bindMessageActions();
    bindDayCardActions();
    updateSendButtonState();
    $("apexOlderMessages")?.addEventListener("click",function(){
      visibleHistoryCount+=WDAIHistory.PAGE_SIZE;
      renderMessages(true);
    });
    if(preserveOlderScroll)container.scrollTop=previousTop+container.scrollHeight-previousHeight;
    else scrollToBottom();
  }

  function renderDayCard(data){
    var d = new Date(data.date);
    var dateStr = d.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" });
    var html = '<div class="ai-day-card" data-day-card="1">';
    html += '<div class="ai-day-card-head">';
    html += '<span>📅</span><span>Dagoverzicht</span>';
    html += '<span class="ai-day-card-date">' + esc(dateStr) + '</span>';
    html += '</div>';
    html += '<div class="ai-day-card-body">' + renderMarkdown(data.text) + '</div>';
    if (data.sources?.length) html += renderSources(data.sources);
    html += '<div class="ai-day-card-actions">';
    html += '<button data-day-action="refresh">Vernieuwen</button>';
    html += '<button data-day-action="copy">Kopieer</button>';
    html += '<button data-day-action="close">Sluiten</button>';
    html += '</div>';
    html += '</div>';
    return html;
  }

  function renderDayLoading(){
    return '<div class="ai-day-card" data-day-card="1">' +
      '<div class="ai-day-card-head"><span>📅</span><span>Dagoverzicht</span>' +
      '<span class="ai-day-card-date">wordt gegenereerd…</span></div>' +
      '<div class="ai-day-card-loading"><span></span><span></span><span></span></div>' +
      '</div>';
  }

  function bindDayCardActions(){
    document.querySelectorAll('[data-day-action]').forEach(function(btn){
      btn.addEventListener("click", function(e){
        e.preventDefault();
        var action = btn.getAttribute("data-day-action");
        if (action === "refresh") refreshDayOverview();
        else if (action === "copy" && dayState.cached){
          copyText(dayState.cached.text);
        }
        else if (action === "close"){
          dayState.cached = null;
          renderMessages();
        }
      });
    });
  }

  // Keep the report compact and treat model notes as plain text, never HTML.
  function normalizeResearch(data, rawSources, answer){
    if (!data || data.mode !== "research" || !data.fusion) return null;
    var report = data.fusion;
    var status = ["review_findings","review_no_findings","review_incomplete"].includes(report.status)
      ? report.status : "review_incomplete";
    var sourceList = Array.isArray(rawSources) ? rawSources.slice(0,8) : [];
    var labels = {missing_evidence:"Ontbrekende onderbouwing",conflicting_accounts:"Mogelijke tegenstrijdigheid",
      date_uncertainty:"Onzekere datering",source_dependence:"Bronafhankelijkheid",
      overconfidence:"Te stellige conclusie",alternative_explanation:"Alternatieve verklaring"};
    var findings = [];
    if(status === "review_findings" && Array.isArray(report.findings)){
      report.findings.slice(0,12).forEach(function(issue){
        if(!Object.prototype.hasOwnProperty.call(labels,issue?.category) || typeof issue.note !== "string" || !issue.note.trim()) return;
        var ids = new Set();
        (Array.isArray(issue.passages) ? issue.passages.slice(0,8) : []).forEach(function(p){
          (Array.isArray(p?.sourceIds) ? p.sourceIds.slice(0,8) : []).forEach(function(id){
            if(Number.isInteger(id) && id>=1 && id<=sourceList.length) ids.add(id);
          });
        });
        var refs = [...ids].map(function(id){
          var source = sourceList[id-1];
          try {
            var url = new URL(source.link);
            if(url.protocol !== "https:" || url.username || url.password) return null;
            return {title:String(source.title || url.hostname).slice(0,200),link:url.href};
          } catch(e){ return null; }
        }).filter(Boolean);
        findings.push({label:labels[issue.category],note:issue.note.trim().slice(0,600),sources:refs});
      });
    }
    if(status === "review_findings" && !findings.length) status = "review_incomplete";
    var lenses = {verification:"Bronkritiek",diplomacy:"Diplomatie",economy:"Economie",
      history:"Geschiedenis",humanitarian:"Humanitaire context",scenarios:"Alternatieve verklaringen"};
    var specialists = (Array.isArray(data.specialists) ? data.specialists.slice(0,2) : [])
      .filter(x=>x && Object.prototype.hasOwnProperty.call(lenses,x.lens))
      .map(function(x){
        // Reuse normalization for each separate report; do not recurse into nested specialist data.
        var normalized=normalizeResearch({mode:"research",fusion:x},sourceList);
        return {lens:lenses[x.lens],status:normalized.status,findings:normalized.findings};
      });
    var passages=[];
    var hasPassages=Array.isArray(data.passages)&&typeof answer==="string";
    if(hasPassages){
      var seen=new Set();
      data.passages.slice(0,32).forEach(function(item){
        if(typeof item?.passage!=="string"||!item.passage.trim()||item.passage.length>1500||!answer.includes(item.passage))return;
        var refs=[],links=new Set();
        for(var id of Array.isArray(item.sourceIds)?item.sourceIds.slice(0,8):[]){
          if(!Number.isInteger(id)||id<1||id>sourceList.length)continue;
          try{
            var source=sourceList[id-1],url=new URL(source.link);
            if(url.protocol!=="https:"||url.username||url.password||url.href.length>2000||links.has(url.href))continue;
            links.add(url.href);refs.push({title:String(source.title||url.hostname).slice(0,200),link:url.href});
          }catch(e){}
        }
        if(!refs.length)return;
        var key=JSON.stringify([item.passage,[...links].sort()]);
        if(seen.has(key))return;
        seen.add(key);
        passages.push({passage:item.passage,sources:refs});
      });
    }
    return { status:status, attributedPassageCount:hasPassages?passages.length:(Number.isInteger(report.attributedPassageCount)
      ? Math.min(32,Math.max(0,report.attributedPassageCount)) : 0), findings:findings,specialists:specialists,
      ...(hasPassages?{passages:passages}:{}) };
  }

  function renderResearch(report){
    if(!report || !Array.isArray(report.findings)) return "";
    var descriptions = {
      review_findings:"AI-review signaleert aandachtspunten.",
      review_no_findings:"De AI-review rapporteerde geen aandachtspunten.",
      review_incomplete:"Geen volledige AI-review beschikbaar."
    };
    var description = descriptions[report.status] || descriptions.review_incomplete;
    var count = Number.isInteger(report.attributedPassageCount) ? Math.min(32,Math.max(0,report.attributedPassageCount)) : 0;
    var specialists=Array.isArray(report.specialists)?report.specialists.slice(0,2):[];
    var html = '<details class="ai-sources apex-research"><summary class="ai-sources-toggle">APEX · Onderzoekscontrole <span class="apex-mini-count">' + report.findings.slice(0,12).length + ' reviewpunten</span></summary>';
    html += '<div class="ai-sources-list"><div class="apex-metrics"><div><strong>' + count + '</strong><span>Passages</span></div><div><strong>' + specialists.length + '</strong><span>Specialisten</span></div></div>';
    html += '<div class="ai-source-item"><strong>' + esc(description) + '</strong>';
    html += '<span class="ai-source-title">Geen onafhankelijke feitenverificatie.</span></div>';
    var passages=Array.isArray(report.passages)?report.passages.slice(0,32):[];
    if(passages.length){
      html += '<details class="apex-specialist"><summary>Brongebonden antwoordpassages ('+passages.length+')</summary>';
      html += '<div class="ai-sources-list"><p>Tekst uit het AI-antwoord met door de aanbieder gekoppelde links, geen citaten uit de originele bronnen.</p>';
      passages.forEach(function(item,i){
        if(typeof item?.passage!=="string")return;
        html += '<div class="ai-source-item"><strong>Passage '+(i+1)+'</strong><span class="ai-source-title">'+esc(item.passage.slice(0,1500))+'</span>';
        (Array.isArray(item.sources)?item.sources.slice(0,8):[]).forEach(function(source){
          try{
            var url=new URL(source.link);
            if(url.protocol!=="https:"||url.username||url.password||url.href.length>2000)return;
            html += '<a class="ai-source-name" href="'+esc(url.href)+'" target="_blank" rel="noopener noreferrer">'+esc(String(source.title||url.hostname).slice(0,200))+'</a>';
          }catch(e){}
        });
        html += '</div>';
      });
      html += '</div></details>';
    }else if(count){
      html += '<p class="ai-source-title">De passagegegevens zijn niet beschikbaar in dit oudere rapport.</p>';
    }
    report.findings.slice(0,12).forEach(function(issue){
      if(!issue || typeof issue.note !== "string") return;
      html += '<div class="ai-source-item"><strong>' + esc(String(issue.label || "").slice(0,100)) + '</strong>';
      html += '<span class="ai-source-title">' + esc(issue.note.slice(0,600)) + '</span>';
      (Array.isArray(issue.sources) ? issue.sources.slice(0,8) : []).forEach(function(source){
        try {
          var url = new URL(source.link);
          if(url.protocol !== "https:" || url.username || url.password) return;
          html += '<a class="ai-source-name" href="' + esc(url.href) + '" target="_blank" rel="noopener noreferrer">' + esc(String(source.title || url.hostname).slice(0,200)) + '</a>';
        } catch(e){}
      });
      html += '</div>';
    });
    (Array.isArray(report.specialists) ? report.specialists.slice(0,2) : []).forEach(function(specialist){
      if(!specialist || typeof specialist.lens !== "string") return;
      var description=descriptions[specialist.status] || descriptions.review_incomplete;
      html += '<details class="apex-specialist"><summary>' + esc(specialist.lens.slice(0,100)) + '</summary><div class="ai-source-item">';
      html += '<span class="ai-source-title">' + esc(description) + '</span>';
      (Array.isArray(specialist.findings) ? specialist.findings.slice(0,12) : []).forEach(function(issue){
        if(!issue || typeof issue.note!=="string")return;
        html += '<p class="ai-source-title">' + esc(String(issue.label || "").slice(0,100)) + ' — ' + esc(issue.note.slice(0,600)) + '</p>';
        (Array.isArray(issue.sources) ? issue.sources.slice(0,8) : []).forEach(function(source){
          try{
            var url=new URL(source.link);
            if(url.protocol!=="https:"||url.username||url.password)return;
            html += '<a class="ai-source-name" href="' + esc(url.href) + '" target="_blank" rel="noopener noreferrer">' + esc(String(source.title || url.hostname).slice(0,200)) + '</a>';
          }catch(e){}
        });
      });
      html += '</div></details>';
    });
    return html + '</div></details>';
  }

  function renderSources(sources){
    var seen = {};
    var unique = [];
    (Array.isArray(sources)?sources:[]).forEach(function(s){
      if(!s||typeof s.link!=="string")return;
      var link;
      try{
        var url=new URL(s.link);
        if(!["https:","http:"].includes(url.protocol)||url.username||url.password)return;
        link=esc(url.href);
      }catch(e){return;}
      if (!link || seen[link]) return;
      seen[link] = 1;
      unique.push({ title: s.title, source: s.publisher || s.source, link: link, date: s.date });
    });
    if (!unique.length) return "";
    var html = '<details class="ai-sources">';
    html += '<summary class="ai-sources-toggle">📚 Bronnen (' + unique.length + ')</summary>';
    html += '<div class="ai-sources-list">';
    unique.forEach(function(s){
      html += '<a class="ai-source-item" href="' + s.link + '" target="_blank" rel="noopener">';
      var sourceLabel = s.source || "";
      var published = Date.parse(s.date);
      if (Number.isFinite(published)) {
        sourceLabel += (sourceLabel ? " · " : "") + new Date(published).toLocaleString("nl-NL", {
          dateStyle: "medium", timeStyle: "short"
        });
      }
      html += '<span class="ai-source-name">' + esc(sourceLabel) + '</span>';
      html += '<span class="ai-source-title">' + esc(s.title || "?") + '</span>';
      html += '</a>';
    });
    html += '</div></details>';
    return html;
  }

  function renderMarkdown(text){
    var s = esc(text || "");
    s = s.replace(/```([\s\S]*?)```/g, '<code>$1</code>');
    s = s.replace(/^### (.+)$/gm, '<strong style="display:block;margin:.5rem 0 .25rem;color:var(--amber)">$1</strong>');
    s = s.replace(/^## (.+)$/gm, '<strong style="display:block;margin:.5rem 0 .25rem;color:var(--amber);font-size:1.05em">$1</strong>');
    s = s.replace(/^# (.+)$/gm, '<strong style="display:block;margin:.5rem 0 .25rem;color:var(--amber);font-size:1.1em">$1</strong>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    s = s.replace(/^\s*[-*]\s+(.+)$/gm, '<span style="display:block;padding-left:1rem;text-indent:-1rem">• $1</span>');
    s = s.replace(/_([^_\n]+)_/g, '<em>$1</em>');
    s = s.replace(/\n/g, "<br>");
    return s;
  }

  function scrollToBottom(){
    var container = $("aiMessages");
    if (!container) return;
    setTimeout(function(){ container.scrollTop = container.scrollHeight; }, 50);
  }

  function bindSuggestions(){
    document.querySelectorAll(".ai-sugg").forEach(function(btn){
      btn.addEventListener("click", function(){
        var q = btn.getAttribute("data-q");
        if (q) sendMessage(q);
      });
    });
  }

  function bindMessageActions(){
    document.querySelectorAll("#aiMessages .ai-action-btn[data-action]").forEach(function(btn){
      btn.addEventListener("click", function(e){
        e.preventDefault();
        e.stopPropagation();
        var action = btn.dataset.action;
        var idx = parseInt(btn.dataset.idx, 10);
        if (isNaN(idx)) return;
        if (action === "copy") copyMessage(idx, btn);
        else if (action === "regenerate") regenerateMessage(idx);
        else if (action === "archive") archiveResearch(idx);
      });
    });
  }

  var apexLibraryInstance=null;
  function researchLibrary(){
    if(!apexLibraryInstance)apexLibraryInstance=WDApexMemory.createLibrary(localStorage);
    return apexLibraryInstance;
  }
  function archiveResearch(idx){
    var msg=AI.history[idx];
    if(!msg?.research || !Number.isSafeInteger(msg.researchedAt) || msg.role!=="ai" || msg.error) return;
    var question=AI.history.slice(0,idx).reverse().find(x=>x.role==="user")?.text;
    try{
      researchLibrary().save({question:question,answer:msg.text,researchedAt:msg.researchedAt,sources:msg.sources,review:msg.research});
      if(window.showToast) window.showToast("Onderzoek lokaal bewaard");
    }catch(e){if(window.showToast)window.showToast("Onderzoek niet bewaard: "+e.message);}
  }
  function renderLibrary(){
    var container=$("apexLibraryResults");
    if(!container)return;
    try{
      var library=researchLibrary(),query=$("apexLibraryQuery")?.value||"";
      var matches=library.lookup(query,$("apexRelatedToggle")?.checked===true,$("apexPartialToggle")?.checked===true);
      var records=matches.exact,related=matches.related,partial=matches.partial||[];
      if($("apexLibraryCount")) $("apexLibraryCount").textContent=records.length+" exacte zoekresultaten"+(related.length?" · "+related.length+" verwante suggesties":"")+(partial.length?" · "+partial.length+" gedeeltelijke overeenkomsten":"");
      function card(record){
        return '<details class="ai-sources" data-apex-record="'+esc(record.id)+'"><summary class="ai-sources-toggle">'+esc(record.question)+'</summary><div class="ai-sources-list" data-apex-body></div></details>';
      }
      function reportBody(record,reasons){
        var date=new Date(record.researchedAt).toLocaleString("nl-NL");
        return '<p>'+esc(date)+' · Historisch AI-onderzoek, niet opnieuw geverifieerd.</p>'+
          (reasons?.length?'<p class="apex-related-reason">Verwant thema: '+esc(reasons.join(", "))+' · geen bewijs voor je zoekvraag.</p>':'')+
          '<div class="ai-msg-text">'+renderMarkdown(record.answer)+'</div>'+renderSources(record.sources)+renderResearch(record.review)+
          '<button type="button" class="ai-action-btn" data-apex-refresh="'+esc(record.id)+'">Onderzoek actualiseren</button> '+
          '<button type="button" class="ai-action-btn" data-apex-export="'+esc(record.id)+'">Kopieer rapport</button> '+
          '<button type="button" class="ai-action-btn" data-apex-remove="'+esc(record.id)+'">Verwijder onderzoek</button>';
      }
      container.innerHTML=(records.length?records.map(card).join(""):'<p>Geen exacte zoekresultaten.</p>')+
        (related.length?'<h3 class="apex-related-heading">Verwante onderzoeken</h3>'+related.map(item=>card(item.record)).join(""):"")+
        (partial.length?'<h3 class="apex-related-heading">Gedeeltelijke zoekmatches</h3><p class="apex-related-reason">Lokale woord- en synoniemherkenning, geen neurale zoekscore. Beoordeel zelf of het onderzoek past.</p>'+partial.map(item=>'<div class="apex-partial-match"><p class="apex-related-reason">Gevonden: '+esc(item.matched.join(", "))+' · Niet gevonden: '+esc(item.missing.join(", "))+'</p>'+card(item.record)+'</div>').join(""):"");
      WDApexLibraryView.bindLazyReports(container,[...records.map(record=>({record,reasons:[]})),...related,...partial.map(item=>({record:item.record,reasons:[]}))],reportBody,bindReportActions);
      function bindReportActions(body){
      body.querySelectorAll("[data-apex-refresh]").forEach(function(btn){
        btn.addEventListener("click",function(){
          try{
            if(AI.sending)throw Error("Stop eerst het lopende onderzoek.");
            var record=researchLibrary().list().find(x=>x.id===btn.dataset.apexRefresh);
            var input=$("aiInput"),control=$("aiWebSearchControl"),web=$("aiWebSearch");
            if(!record||!input)throw Error("Onderzoek niet beschikbaar.");
            if(!control||control.hidden||!web)throw Error("Internetonderzoek is nog niet beschikbaar.");
            var draft=WDApexMemory.prepareRefresh(record);
            if(input.value.trim()&&!confirm("Huidige conceptvraag vervangen?"))return;
            input.value=draft;
            input.dispatchEvent(new Event("input",{bubbles:true}));
            web.checked=true;
            if($("apexFollowContext"))$("apexFollowContext").checked=false;
            updateApexStatus();
            $("apexLibraryDialog")?.close();
            input.focus();
            if(window.showToast)window.showToast("Nieuwe onderzoeksvraag klaar. Controleer en verstuur zelf.");
          }catch(e){if(window.showToast)window.showToast(e.message);}
        });
      });
      body.querySelectorAll("[data-apex-export]").forEach(function(btn){
        btn.addEventListener("click",function(){
          try{
            var record=researchLibrary().list().find(x=>x.id===btn.dataset.apexExport);
            if(!record)throw Error("Onderzoek niet gevonden");
            copyText(WDApexMemory.formatReport(record));
          }catch(e){if(window.showToast)window.showToast("Rapport niet gekopieerd");}
        });
      });
      body.querySelectorAll("[data-apex-remove]").forEach(function(btn){
        btn.addEventListener("click",function(){
          if(!confirm("Dit onderzoek verwijderen?"))return;
          try{researchLibrary().remove(btn.dataset.apexRemove);renderLibrary();}
          catch(e){if(window.showToast)window.showToast("Verwijderen mislukt");}
        });
      });
      }
    }catch(e){container.textContent="Lokaal archief niet beschikbaar.";if($("apexLibraryCount")) $("apexLibraryCount").textContent="";}
  }
  function bindLibrary(){
    var dialog=$("apexLibraryDialog");
    $("apexLibraryOpen")?.addEventListener("click",function(){if(dialog&&!dialog.open){renderLibrary();dialog.showModal();}});
    var searchTimer=null;
    $("apexLibraryQuery")?.addEventListener("input",function(){
      clearTimeout(searchTimer);
      searchTimer=setTimeout(function(){if(dialog?.open)renderLibrary();},160);
    });
    dialog?.addEventListener("close",function(){
      clearTimeout(searchTimer);
      apexLibraryInstance?.releaseIndex();
      $("apexLibraryResults")?.replaceChildren();
    });
    $("apexRelatedToggle")?.addEventListener("change",renderLibrary);
    $("apexPartialToggle")?.addEventListener("change",renderLibrary);
    $("apexLibraryClose")?.addEventListener("click",function(){dialog?.close();});
    $("apexLibraryClear")?.addEventListener("click",function(){
      if(!confirm("Alle lokaal bewaarde APEX-onderzoeken wissen?"))return;
      try{researchLibrary().clear();renderLibrary();}
      catch(e){if(window.showToast)window.showToast("Wissen mislukt");}
    });
  }

  function copyText(text){
    if (navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(text).then(function(){
        if (window.showToast) window.showToast("Gekopieerd!");
      }).catch(function(){
        if (window.showToast) window.showToast("Kopiëren mislukt");
      });
    } else {
      var ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); if (window.showToast) window.showToast("Gekopieerd!"); }catch(e){}
      document.body.removeChild(ta);
    }
  }

  function copyMessage(idx, btn){
    var msg = AI.history[idx];
    if (!msg || !msg.text) return;
    copyText(msg.text);
    if (btn){
      var old = btn.textContent;
      btn.textContent = "✓";
      setTimeout(function(){ btn.textContent = old; }, 1200);
    }
  }

  function regenerateMessage(aiIdx){
    if(AI.sending)return;
    var draft=WDAIHistory.repeatDraft(AI.history,aiIdx);
    var input=$("aiInput"),control=$("aiWebSearchControl"),web=$("aiWebSearch");
    if(!draft||!input)return;
    if(draft.webSearch===true&&(!control||control.hidden||!web)){
      if(window.showToast)window.showToast("Internetonderzoek is nog niet beschikbaar.");
      return;
    }
    if(input.value.trim()&&!confirm("Huidige conceptvraag vervangen?"))return;
    if(web&&draft.webSearch!==null)web.checked=draft.webSearch;
    if($("apexFollowContext"))$("apexFollowContext").checked=false;
    input.value=draft.text;
    input.dispatchEvent(new Event("input",{bubbles:true}));
    updateApexStatus();
    input.focus();
    if(window.showToast)window.showToast("Vraag klaargezet. Controleer de modus en verstuur zelf.");
  }

  function saveHistory(){
    try {
      var toSave = AI.history.slice(-STORAGE_MAX_MSGS);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
    } catch(e){
      LOG("Kon geschiedenis niet opslaan:",e.message);
      if(window.showToast)window.showToast("Chatgeschiedenis kon niet worden opgeslagen. Bewaar belangrijke onderzoeken apart.");
    }
  }

  function loadHistory(){
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      var restored=WDAIHistory.restoreHistory(JSON.parse(raw),STORAGE_MAX_MSGS);
      AI.history=restored.messages;
      if(restored.invalid){
        LOG("Ongeldige chatberichten overgeslagen:",restored.invalid);
        if(window.showToast)window.showToast("Enkele opgeslagen chatberichten waren beschadigd.");
      }
      LOG("Geschiedenis hersteld:",AI.history.length,"berichten");
    } catch(e){ LOG("Kon geschiedenis niet laden:", e.message); }
  }

  function clearHistoryStorage(){
    try { localStorage.removeItem(STORAGE_KEY); }catch(e){}
  }

  function extractTokenFromEvent(evt){
    if (evt == null) return null;
    if (typeof evt === "string") return evt;
    if (evt.token != null) return String(evt.token);
    if (evt.delta != null && typeof evt.delta === "string") return evt.delta;
    if (evt.text != null) return String(evt.text);
    if (evt.content != null) return String(evt.content);
    if (evt.choices && evt.choices[0]){
      var c = evt.choices[0];
      if (c.delta && c.delta.content != null) return String(c.delta.content);
      if (c.text != null) return String(c.text);
      if (c.message && c.message.content != null) return String(c.message.content);
    }
    return null;
  }

  function extractMetaFromEvent(evt){
    var meta = {};
    if (!evt || typeof evt !== "object") return meta;
    if (evt.provider) meta.provider = evt.provider;
    if (evt.model) meta.model = evt.model;
    if (evt.sources && Array.isArray(evt.sources)) meta.sources = evt.sources;
    return meta;
  }

  function askForAccessCode(signal, context){
    var dialog = $("aiAccessDialog");
    var form = $("aiAccessForm");
    var input = $("aiAccessCode");
    var cancel = $("aiAccessCancel");
    if (!dialog?.showModal || dialog.open || signal.aborted) return Promise.resolve("");
    var explanation=$("aiAccessReason");
    if(explanation)explanation.textContent=context?.rejected
      ?"De eerder gebruikte toegangscode is geweigerd. Voer de huidige Wardesk-code in."
      :"De Wardesk-server is beveiligd. Voer de ingestelde toegangscode in.";
    return new Promise(function(resolve){
      function submit(event){
        event.preventDefault();
        finish(input.value.trim());
      }
      function dismiss(){ finish(""); }
      function finish(code){
        form.removeEventListener("submit", submit);
        cancel.removeEventListener("click", dismiss);
        dialog.removeEventListener("close", dismiss);
        signal.removeEventListener("abort", dismiss);
        input.value = "";
        if (dialog.open) dialog.close();
        resolve(code);
      }
      form.addEventListener("submit", submit);
      cancel.addEventListener("click", dismiss);
      dialog.addEventListener("close", dismiss);
      signal.addEventListener("abort", dismiss, { once: true });
      dialog.showModal();
    });
  }

  var requestAi = IS_APEX ? WDAIAccess.createDeviceRequest(WDAIAccess.storage) : WDAIAccess.createAiRequest(WORKER_URL, askForAccessCode, fetch, WDAIAccess.storage);

  async function tryStreamingFetch(payload, onMeta, signal){
    var r = await requestAi(payload, signal);

    if (!r.ok){
      var friendly = "Worker HTTP " + r.status;
      try {
        var errData = await r.json();
        if (errData.error) friendly = errData.error + (errData.hint ? " — " + errData.hint : "");
      } catch(e){
        if (signal.aborted) throw e;
      }
      if (r.status === 401) friendly = IS_APEX ? "Dit APEX-apparaat is nog niet goedgekeurd. Deel uitsluitend de publieke apparaatvingerafdruk uit Dienstconfiguratie met de beheerder." : "Wardesk-toegangscode ontbreekt of is geweigerd. Gebruik de AUTH_TOKEN van de Worker newsfeed2.";
      var httpErr = new Error(friendly);
      httpErr._httpStatus = r.status;
      throw httpErr;
    }

    var ct = (r.headers.get("content-type") || "").toLowerCase();
    if (!WDAIStream.isStreaming(ct)) return { mode: "json", data: await r.json() };

    var fullText = "";
    for await (var evt of WDAIStream.events(r.body, ct)){
      if (evt.error) throw new Error(evt.error);
      var meta = extractMetaFromEvent(evt);
      if (Object.keys(meta).length && typeof onMeta === "function") onMeta(meta);

      var tok = extractTokenFromEvent(evt);
      if (tok != null && tok.length){
        fullText += tok;
        updateStreamingDom(fullText);
      }
    }
    return { mode: "stream", text: fullText };
  }

  async function streamWithRetry(payload, onMeta, signal){
    var lastError = null;
    // A lost response does not imply the provider did not bill a research request.
    var maxAttempts = payload.webSearch === true ? 1 : RETRY_MAX_ATTEMPTS;
    for (var attempt = 0; attempt < maxAttempts; attempt++){
      if (attempt > 0 && AI.streaming){ AI.streaming.text = ""; updateStreamingDom(""); }
      try {
        var result = await tryStreamingFetch(payload, onMeta, signal);
        if (attempt > 0) LOG("Retry geslaagd na " + attempt + " poging(en)");
        return result;
      } catch(e){
        lastError = e;
        if (signal.aborted) throw signal.reason || e;
        if (isAbortError(e)) { LOG("Abort tijdens poging " + (attempt + 1) + " — stop retry"); throw e; }
        if (hasReceivedTokens()) { LOG("Stream brak na tokens — partial bewaard"); throw e; }
        if (isNonRetryableError(e)) { LOG("Niet-retryable fout: " + e.message); throw e; }
        if (attempt >= maxAttempts - 1) { LOG("Alle " + maxAttempts + " pogingen faalden"); throw e; }
        var baseDelay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
        var jitter = baseDelay * RETRY_JITTER_RATIO * (Math.random() * 2 - 1);
        var totalDelay = Math.max(500, Math.round(baseDelay + jitter));
        LOG("Poging " + (attempt + 1) + "/" + maxAttempts + " faalde — retry in " + totalDelay + "ms");
        await sleep(totalDelay, signal);
      }
    }
    throw lastError || new Error("Onbekende fout");
  }

  function initVoiceInput(){
    var SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition){
      voiceState.supported = false;
      LOG("Voice input: Web Speech API niet beschikbaar");
      return false;
    }
    voiceState.supported = true;

    var inputWrap = document.querySelector(".ai-input-wrap");
    if (!inputWrap) return false;

    if (document.getElementById("aiVoiceBtn")) return true;

    var btn = document.createElement("button");
    btn.type = "button";
    btn.id = "aiVoiceBtn";
    btn.className = "ai-voice-btn";
    btn.setAttribute("aria-label", "Spraak invoer");
    btn.innerHTML = "🎤";
    inputWrap.insertBefore(btn, inputWrap.firstChild);
    inputWrap.classList.add("has-voice");

    var rec = new SpeechRecognition();
    rec.lang = "nl-NL";
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = function(){
      voiceState.active = true;
      btn.classList.add("recording");
      btn.innerHTML = "⏹";
      var input = $("aiInput");
      if (input) voiceState.originalInput = input.value;
      abortWarmup();
      LOG("Voice: opname gestart");
    };

    rec.onresult = function(event){
      var interim = "";
      var finalTxt = "";
      for (var i = event.resultIndex; i < event.results.length; i++){
        var t = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalTxt += t;
        else interim += t;
      }
      var input = $("aiInput");
      if (!input) return;
      var base = voiceState.originalInput ? voiceState.originalInput + " " : "";
      input.value = (base + finalTxt + interim).trim();
      input.style.height = "auto";
      input.style.height = Math.min(input.scrollHeight, 100) + "px";
    };

    rec.onerror = function(e){
      LOG("Voice fout: " + (e.error || "onbekend"));
      if (e.error === "not-allowed") {
        if (window.showToast) window.showToast("Microfoon niet toegestaan");
      } else if (e.error === "no-speech"){
        if (window.showToast) window.showToast("Geen spraak gedetecteerd");
      }
      stopVoice();
    };

    rec.onend = function(){
      stopVoice();
      LOG("Voice: opname gestopt");
    };

    voiceState.recognition = rec;

    btn.addEventListener("click", function(e){
      e.preventDefault();
      if (voiceState.active) { try { rec.stop(); } catch(err){} }
      else startVoice();
    });

    window.addEventListener("online", updateVoiceVisibility);
    window.addEventListener("offline", updateVoiceVisibility);
    updateVoiceVisibility();

    return true;
  }

  function updateVoiceVisibility(){
    var btn = document.getElementById("aiVoiceBtn");
    if (!btn) return;
    if (!navigator.onLine) btn.classList.add("hidden");
    else btn.classList.remove("hidden");
  }

  function startVoice(){
    if (AI.sending){
      if (window.showToast) window.showToast("AI is bezig — wacht even");
      return;
    }
    if (!voiceState.recognition) return;
    if (!navigator.onLine){
      if (window.showToast) window.showToast("Offline — geen spraak");
      return;
    }
    try { voiceState.recognition.start(); }
    catch(e){ LOG("Voice start fout: " + e.message); }
  }

  function stopVoice(){
    voiceState.active = false;
    var btn = document.getElementById("aiVoiceBtn");
    if (btn){ btn.classList.remove("recording"); btn.innerHTML = "🎤"; }
  }

  function getDayKey(){
    var now = new Date();
    var adjusted = new Date(now.getTime());
    if (now.getHours() < DAYOVERVIEW_RESET_HOUR){
      adjusted.setDate(adjusted.getDate() - 1);
    }
    var y = adjusted.getFullYear();
    var m = String(adjusted.getMonth() + 1).padStart(2, "0");
    var d = String(adjusted.getDate()).padStart(2, "0");
    return DAYOVERVIEW_CACHE_PREFIX + y + "-" + m + "-" + d;
  }

  function loadDayOverviewFromCache(){
    var key = getDayKey();
    var entry = responseCache[key];
    if (entry && entry.text){
      dayState.cached = {
        text: entry.text,
        date: entry.t || Date.now(),
        provider: entry.provider || "",
        sources: entry.sources || []
      };
      return true;
    }
    return false;
  }

  function initDayOverview(){
    if (loadDayOverviewFromCache()){
      LOG("Dagoverzicht uit cache (" + (dayState.cached.text.length) + " chars)");
      renderMessages();
      return true;
    }
    LOG("Geen dagoverzicht in cache — lazy bij klik");
    return false;
  }

  async function refreshDayOverview(){
    if(IS_APEX)return sendMessage("Geef een beknopt overzicht van het belangrijkste publieke nieuws van vandaag met bronverwijzingen.");
    if (dayState.loading) return;
    if (AI.sending){
      if (window.showToast) window.showToast("AI is bezig");
      return;
    }

    dayState.loading = true;
    renderMessages();

    var controller = new AbortController();
    dayState.requestAbort = controller;
    var timeoutId = setTimeout(function(){ controller.abort(); }, STREAM_TIMEOUT_MS);

    try {
      var question = "Geef een beknopt dagoverzicht van het belangrijkste nieuws van vandaag. Gebruik 3-5 bulletpoints. Max 200 woorden.";
      var articles = await buildArticleContext(question, MAX_ARTICLES);
      if (controller.signal.aborted) return;
      if (!articles.length) {
        if (window.showToast) window.showToast("Geen nieuws met een publicatiedatum van vandaag beschikbaar.");
        return;
      }
      var payload = {
        message: question,
        articles: articles,
        history: [],
        clientDate: new Date().toISOString(),
        stream: true
      };
      var r = await requestAi(payload, controller.signal);

      if (!r.ok) throw new Error("HTTP " + r.status);

      var ct = (r.headers.get("content-type") || "").toLowerCase();
      var fullText = "";
      var provider = "";
      var reported = [];

      if (!WDAIStream.isStreaming(ct)){
        var data = await r.json();
        fullText = data.response || "";
        provider = data.provider || "";
        reported = data.sources;
      } else {
        for await (var evt of WDAIStream.events(r.body, ct)){
          if (evt.error) throw new Error(evt.error);
          if (evt.provider) provider = evt.provider;
          if (Array.isArray(evt.sources)) reported = evt.sources;
          var tok = extractTokenFromEvent(evt);
          if (tok) fullText += tok;
        }
      }

      if (!fullText.trim()) throw new Error("Leeg antwoord");

      var result = fullText.trim().slice(0, DAYOVERVIEW_MAX_CHARS);
      var sources = WDAIContext.matchCitations(reported, articles);

      responseCache[getDayKey()] = {
        text: result,
        provider: provider,
        sources: sources,
        t: Date.now()
      };
      saveCache();

      dayState.cached = {
        text: result,
        date: Date.now(),
        provider: provider,
        sources: sources
      };
      LOG("Dagoverzicht gegenereerd via " + (provider || "?") + " (" + result.length + " chars)");

    } catch(e){
      if (isAbortError(e)) LOG("Dagoverzicht afgebroken");
      else LOG("Dagoverzicht fout: " + e.message);
      if (!isAbortError(e) && window.showToast) window.showToast("Kon dagoverzicht niet laden");
    } finally {
      clearTimeout(timeoutId);
      dayState.loading = false;
      dayState.requestAbort = null;
      renderMessages();
    }
  }

  function bindDayButton(){
    var dayBtn = $("aiDayBtn");
    if (!dayBtn) return;
    dayBtn.addEventListener("click", function(){
      if(IS_APEX){refreshDayOverview();return;}
      if (dayState.loading) return;
      if (dayState.cached){
        dayState.cached = null;
        renderMessages();
        return;
      }
      if (loadDayOverviewFromCache()){
        renderMessages();
        if (window.showToast) window.showToast("Dagoverzicht getoond");
        return;
      }
      refreshDayOverview();
    });
  }

  function scheduleWarmup(){
    warmupState.scheduled = true;
    warmupState.aborted = true;
    LOG("Warmup uitgeschakeld (v1.20 — data/batterij)");
    return;
  }

  function startWarmup(){
    LOG("Warmup overgeslagen — uitgeschakeld in v1.20");
    return;
  }

  async function warmupFetch(question){
    return false;
  }

  function abortWarmup(){
    warmupState.aborted = true;
    if (warmupState.currentAbort){
      try { warmupState.currentAbort.abort(); } catch(e){}
    }
  }

  async function sendMessage(text){
    if (AI.sending) return;
    if (!text || !text.trim()) return;

    if (voiceState.active && voiceState.recognition){
      try { voiceState.recognition.stop(); } catch(e){}
    }

    abortWarmup();

    var now = Date.now();
    if (now - lastRequestTime < MIN_REQUEST_INTERVAL){
      var wait = Math.ceil((MIN_REQUEST_INTERVAL - (now - lastRequestTime)) / 1000);
      if (window.showToast) window.showToast("Even wachten (" + wait + "s)");
      return;
    }
    lastRequestTime = now;

    var originalQuestion = text.trim().slice(0, 4000);
    var webSearch = IS_APEX || ($("aiWebSearchControl")?.hidden === false && $("aiWebSearch")?.checked === true);
    var follow=$("apexFollowContext");
    var requestedContext=webSearch&&follow?.checked===true&&!follow.disabled;
    var composed=WDAIContext.composeResearchQuestion(originalQuestion,requestedContext?WDAIContext.previousQuestion(AI.history):"");
    if(requestedContext&&!composed.usedContext){
      if(window.showToast)window.showToast("Beide vragen passen niet binnen de limiet. Verkort de vraag of schakel vervolgcontext uit.");
      return;
    }
    var message=composed.message;
    var freshness=WDAIContext.temporalWindow(originalQuestion);
    if(follow)follow.checked=false;
    var history = AI.history.slice(-6).map(function(turn){
      return { role: turn.role, text: String(turn.text || "").slice(0, 4000) };
    });
    var articles = [];
    var requestStarted=performance.now();
    AI.history.push({ role: "user", text: message, webSearch:webSearch, ...(composed.usedContext?{originalQuestion:originalQuestion}: {}) });
    if (AI.history.length > 80) AI.history = AI.history.slice(-80);
    saveHistory();

    AI.sending = true;
    const controller = new AbortController();
    const signal = controller.signal;
    AI.abortController = controller;
    const deadline = setTimeout(() => controller.abort(new DOMException("De AI-dienst antwoordde te laat.", "TimeoutError")),
      STREAM_TIMEOUT_MS);
    AI.streaming = { text: "", sources: [], provider: "", model: "" };
    renderMessages();

    var input = $("aiInput");
    if (input){ input.value = ""; input.style.height = "auto"; }

    try {
      if (!webSearch) articles = await WDAIAccess.withAbort(buildArticleContext(message, MAX_ARTICLES, history), signal);
      // Never send an empty current-news context to the legacy model as if it were current evidence.
      if(!webSearch&&freshness&&(!articles.length||freshness.kind==="unsupported")){
        throw new Error(freshness.kind==="unsupported"?"De gevraagde periode is niet eenduidig. Kies één periode.":"Geen passende gedateerde publicaties in de gevraagde periode in de lokale nieuwscontext. Dit betekent niet dat er niets is gebeurd. Gebruik internetonderzoek zodra de live dienst beschikbaar is.");
      }
      var cacheKey = hashMessage(JSON.stringify([message, history, articles, webSearch, "research-v2"]));
      var cached = responseCache[cacheKey];
      if (!webSearch && !freshness && cached && (Date.now() - cached.t) < CACHE_MAX_AGE && cacheKey.indexOf(DAYOVERVIEW_CACHE_PREFIX) !== 0){
        LOG("Antwoord uit cache");
        AI.streaming.text = cached.text;
        updateStreamingDom(cached.text);
        await sleep(200, signal);
        AI.history.push({
          role: "ai",
          text: cached.text,
          sources: cached.sources,
          provider: cached.provider || "",
          model: cached.model || "",
          delivery:"cache",durationMs:Math.round(performance.now()-requestStarted)
        });
        if (AI.history.length > 80) AI.history = AI.history.slice(-80);
        saveHistory();
        return;
      }

      LOG("Verstuur met", articles.length, "artikelen (streaming)");

      var payload = webSearch ? { message: message, webSearch: true, stream: false } : {
        message: freshness ? "Beantwoord uitsluitend op basis van de aangeleverde gedateerde publicaties. Publicatiedatum is niet gebeurtenisdatum. Benoem ontbrekende informatie en beperkingen; geen onbevestigde actuele claims.\n\n"+message : message,
        articles: articles,
        history: freshness ? [] : history,
        clientDate: new Date().toISOString(),
        stream: true
      };

      var onMeta = function(meta){
        if (!AI.streaming) return;
        if (meta.provider) AI.streaming.provider = meta.provider;
        if (meta.model) AI.streaming.model = meta.model;
        if (meta.sources && Array.isArray(meta.sources) && meta.sources.length) {
          AI.streaming.sources = meta.sources;
        }
      };

      var result = await streamWithRetry(payload, onMeta, signal);

      if (webSearch && (result.mode !== "json" || result.data.webGrounded !== true)){
        throw new Error("De live AI-dienst heeft internetzoeken nog niet bevestigd.");
      }

      if (result.mode === "json"){
        LOG("Worker streamt niet — JSON fallback");
        var data = result.data;
        if (data.error) throw new Error(data.error);
        var responseText = data.response || "(geen antwoord)";
        AI.streaming.text = responseText;
        updateStreamingDom(responseText);
        await sleep(150, signal);
        AI.streaming.provider = data.provider || "";
        AI.streaming.model = data.model || "";
        if (data.sources && Array.isArray(data.sources) && data.sources.length) {
          AI.streaming.sources = data.sources;
        }
        result.text = responseText;
      }

      var finalText = result.text || AI.streaming.text || "(geen antwoord)";
      var sources = webSearch ? AI.streaming.sources.filter(function(source){
        try {
          var url = new URL(source.link);
          return url.protocol === "https:" && !url.username && !url.password;
        } catch(e){ return false; }
      }).slice(0, 8) : WDAIContext.matchCitations(AI.streaming.sources, articles);

      var research = webSearch ? normalizeResearch(result.data?.research, result.data?.sources, finalText) : null;
      AI.history.push({
        role: "ai",
        text: finalText,
        sources: sources,
        ...(research ? { research: research, researchedAt: Date.now() } : {}),
        provider: AI.streaming.provider || "",
        model: AI.streaming.model || "",
        delivery:"network",durationMs:Math.round(performance.now()-requestStarted)
      });
      if (AI.history.length > 80) AI.history = AI.history.slice(-80);
      saveHistory();

      if (!webSearch && !freshness) responseCache[cacheKey] = {
        text: finalText,
        sources: sources,
        provider: AI.streaming.provider || "",
        model: AI.streaming.model || "",
        t: Date.now()
      };
      cleanupCache();
      saveCache();
      LOG("Stream afgerond via", AI.streaming.provider || "?");

    } catch(e){
      var isAbort = signal.reason?.name !== "TimeoutError" && isAbortError(e);
      if (isAbort){
        LOG("Stream gestopt door gebruiker");
        var partial = AI.streaming && AI.streaming.text ? AI.streaming.text : "";
        AI.history.push({
          role: "ai",
          text: partial.length ? partial + "\n\n_(gestopt)_" : "_(gestopt)_",
          sources: [],
          provider: "local-partial"
        });
        saveHistory();
        if (window.showToast) window.showToast("Gestopt");
      } else {
        LOG("Stream faalde:", e.message);
        if (AI.streaming && AI.streaming.text){
          AI.history.push({
            role: "ai",
            text: AI.streaming.text + "\n\n_(onvolledig)_",
            sources: WDAIContext.matchCitations(AI.streaming.sources, articles),
            provider: "local-partial"
          });
        } else if (webSearch){
          AI.history.push({ role: "ai", text: e.message || "Internetzoeken is niet beschikbaar.", error: true });
        } else if (articles.length){
          AI.history.push({
            role: "ai",
            text: (e._httpStatus === 401 ? "Er is een geldige AI-toegangscode nodig." : "De AI-dienst is niet beschikbaar.") +
              " Hieronder staan relevante artikelen uit je nieuwsfeed.",
            sources: articles.slice(0, 5),
            provider: "Lokale nieuwszoeker"
          });
        } else {
          AI.history.push({
            role: "ai",
            text: "⚠️ " + (e.message || "Fout") + "\n\nProbeer het opnieuw.",
            error: true
          });
        }
        saveHistory();
      }
    } finally {
      clearTimeout(deadline);
      AI.sending = false;
      if (streamingFrame !== null) {
        cancelAnimationFrame(streamingFrame);
        streamingFrame = null;
      }
      AI.streaming = null;
      AI.abortController = null;
      renderMessages();
    }
  }

  function stopStreaming(){
    if (AI.abortController){
      try { AI.abortController.abort(); } catch(e){}
    }
  }

  function clearChat(){
    if (AI.sending) {
      if(window.showToast) window.showToast("Stop eerst de lopende AI-aanvraag");
      return;
    }
    if (!AI.history.length) return;
    if (!confirm("Gesprek wissen? Bewaarde APEX-onderzoeken blijven in de kennisbank totdat je die afzonderlijk wist.")) return;
    AI.history = [];
    visibleHistoryCount=WDAIHistory.PAGE_SIZE;
    clearHistoryStorage();
    renderMessages();
  }

  function bindUI(){
    var input = $("aiInput");
    var sendBtn = $("aiSendBtn");
    var clearBtn = $("aiClearBtn");

    if (sendBtn){
      sendBtn.addEventListener("click", function(){
        if (AI.sending){ stopStreaming(); return; }
        sendMessage(input ? input.value : "");
      });
    }

    if (input){
      input.addEventListener("keydown", function(e){
        if (e.key === "Enter" && !e.shiftKey){
          e.preventDefault();
          if (AI.sending) return;
          sendMessage(input.value);
        }
      });
      input.addEventListener("input", function(){
        input.style.height = "auto";
        input.style.height = Math.min(input.scrollHeight, 100) + "px";
      });
    }

    if (clearBtn) clearBtn.addEventListener("click", clearChat);
    $("aiWebSearch")?.addEventListener("change",updateApexStatus);
    $("apexFollowContext")?.addEventListener("change",updateApexStatus);
    $("apexCheckServices")?.addEventListener("click",revealSupportedWebSearch);
    $("wdCopyFingerprint")?.addEventListener("click",async function(){
      const value=$("apexDeviceFingerprint")?.textContent||"";
      if(!/^[a-f0-9]{64}$/.test(value))return;
      try{await navigator.clipboard.writeText(value);window.showToast?.("Publieke vingerafdruk gekopieerd");}
      catch{window.showToast?.("Selecteer de publieke vingerafdruk om te kopiëren.");}
    });

    initVoiceInput();
    bindDayButton();
    bindLibrary();
  }

  function serviceSnapshot(data){
    const features=data?.status==="ok"&&data.features&&typeof data.features==="object"?data.features:null;
    const state=key=>typeof features?.[key]==="boolean"?features[key]:null;
    const preview=data?.status==="ok"&&data.environment==="isolated-apex-preview";
    return {chat:preview?(state("webSearch")===true?true:state("aiBackend")):state("aiBackend"),web:state("webSearch"),review:state("researchReview"),specialists:state("researchSpecialists"),freeResearch:state("freeResearch"),freeClassification:state("freeClassification"),
      model:preview&&state("webSearch")===true&&/^gemini-[a-z0-9.-]+$/.test(data.model||"")?data.model:null};
  }

  var serviceCheckRunning=false;
  async function revealSupportedWebSearch(){
    if(serviceCheckRunning)return;
    var control=$("aiWebSearchControl"),button=$("apexCheckServices"),status=$("apexServiceStatus");
    if(!control)return;
    serviceCheckRunning=true;
    if(button)button.disabled=true;
    if(status)status.textContent="Configuratie controleren…";
    const compact=$("wdApexConnection");if(compact){compact.textContent="Controleren…";compact.dataset.state="unknown";}
    var controller=new AbortController();
    var timer=setTimeout(()=>controller.abort(),5000);
    var snapshot=serviceSnapshot(null),received=false,approval="unknown";
    try{
      var response=await fetch(new URL("/health",WORKER_URL),{
        credentials:"omit",redirect:"error",cache:"no-store",signal:controller.signal
      });
      if(response.ok){
        var data=await response.json();
        if(data?.status==="ok"&&data.features&&typeof data.features==="object"){
          snapshot=serviceSnapshot(data);
          received=true;
          if(IS_APEX&&data.environment==="isolated-apex-preview")approval=await WDAIAccess.checkDeviceApproval(WDAIAccess.storage,controller.signal);
        }
      }
    }catch(e){LOG("Dienstconfiguratie niet bereikbaar");}
    finally{
      clearTimeout(timer);
      serviceCheckRunning=false;
      if(button)button.disabled=false;
      // Preserve a previously confirmed mode on a transient connection error.
      // An explicit false from the worker overrides the previous result.
      if(IS_APEX&&snapshot.freeResearch===true){
        const detail=control.querySelector("small");
        if(detail)detail.textContent="Gratis publieke bronnen · AI-indeling binnen gratis quotum";
      }
      if(snapshot.web!==null){
        control.hidden=!snapshot.web;
        if(!IS_APEX&&!snapshot.web&&$("aiWebSearch"))$("aiWebSearch").checked=false;
      }
      var label=value=>value===true?"Gemeld als ingesteld":value===false?"Niet ingesteld":"Onbekend";
      for(var [key,id] of [["chat","apexServiceChat"],["web","apexServiceWeb"],["review","apexServiceReview"],["specialists","apexServiceSpecialists"]]){
        var item=$(id);
        if(item){item.textContent=label(snapshot[key]);item.dataset.state=snapshot[key]===true?"configured":snapshot[key]===false?"missing":"unknown";}
      }
      if(IS_APEX){
        const deviceStatus=$("apexDeviceStatus"),model=$("apexServiceModel");
        if(deviceStatus)deviceStatus.textContent=({approved:"Apparaat goedgekeurd",pending:"Eenmalige goedkeuring door beheerder vereist",disabled:"AI-dienst uitgeschakeld",unknown:"Apparaattoegang niet bevestigd"})[approval];
        if(model)model.textContent=snapshot.freeResearch===true?(snapshot.freeClassification===true?"Gratis Workers AI · titelindeling":"Gratis bronnen · geen AI-model"):snapshot.model||"Onbekend";
      }
      if(compact){
        let label="Niet bevestigd",state="unknown";
        if(received&&snapshot.web===false){label="Zoeken niet ingesteld";state="missing";}
        else if(IS_APEX&&approval==="pending"){label="Goedkeuring vereist";state="missing";}
        else if(IS_APEX&&approval==="disabled"){label="Dienst uitgeschakeld";state="missing";}
        else if(received&&snapshot.web===true&&(!IS_APEX||approval==="approved")){label=snapshot.freeResearch===true?"Gratis zoeken ingesteld":"Zoeken ingesteld";state="configured";}
        compact.textContent=label;compact.dataset.state=state;
      }
      if(status)status.textContent=received?"Configuratie gemeld om "+new Date().toLocaleTimeString("nl-NL",{hour:"2-digit",minute:"2-digit"})+". Geen live modeltest.":"Dienstcontrole niet beschikbaar. Probeer opnieuw.";
      updateApexStatus();
    }
  }

  function init(){
    if (AI.initialized) return;
    AI.initialized = true;
    LOG("init");
    loadHistory();
    loadCache();
    getMilitaryCountries();
    if(!IS_APEX)initDayOverview();
    if(IS_APEX){
      var device=$("apexDeviceFingerprint"), panel=$("apexDevicePanel");
      if(panel)panel.hidden=false;
      WDAIAccess.deviceFingerprint(WDAIAccess.storage).then(value=>{if(device)device.textContent=value;const copy=$("wdCopyFingerprint");if(copy)copy.disabled=!/^[a-f0-9]{64}$/.test(value);})
        .catch(()=>{if(device)device.textContent="Beveiligde apparaatsleutel niet beschikbaar.";});
      var toggle=$("aiWebSearch");if(toggle){toggle.checked=true;toggle.disabled=true;}
    }
    revealSupportedWebSearch();
    bindUI();
    renderMessages();
    LOG("Warmup overgeslagen (v1.20 — data/batterij)");
  }

  window.AIAPI = {
    init: init,
    send: sendMessage,
    stop: stopStreaming,
    clear: clearChat,
    warmup: startWarmup,
    abortWarmup: abortWarmup,
    dayOverview: refreshDayOverview,
    state: AI,
    version: "v1.50",
    _warmupState: warmupState,
    _dayState: dayState,
    _voiceState: voiceState,
    _buildArticleContext: buildArticleContext,
    _buildMilitaryContext: buildMilitaryContext,
    _hashMessage: hashMessage
  };

  function setupWatcher(){
    var aiView = document.getElementById("viewAi");
    if (!aiView) return;

    if (!aiView.hidden && getComputedStyle(aiView).display !== "none"){
      init();
    }

    document.querySelectorAll(".bottom-tabs .tab").forEach(function(tab){
      tab.addEventListener("click", function(){
        if (tab.dataset.view === "ai"){
          setTimeout(function(){
            if (!AI.initialized) init();
          }, 200);
        }
      });
    });
  }

  if (document.readyState !== "loading"){
    setTimeout(setupWatcher, 500);
  } else {
    document.addEventListener("DOMContentLoaded", function(){
      setTimeout(setupWatcher, 500);
    });
  }

  wdLog.info("[WAR DESK] ai-chat.js v1.29 geladen");
})();
