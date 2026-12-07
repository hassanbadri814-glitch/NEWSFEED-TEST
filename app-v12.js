/* ============================================================
   WAR DESK v13.4 — App Orchestration
   - v13.3 basis (zonder swipe)
   - v13.4: AI view toegevoegd aan views object
   ============================================================ */

(function(){
  "use strict";

  const $ = (id) => document.getElementById(id);
  const APP_VERSION = window.APP_VERSION || "v14.21";

  const ready = (fn) => {
    if(document.readyState !== "loading") fn();
    else document.addEventListener("DOMContentLoaded", fn);
  };

  function haptic(ms){
    try{ if(navigator.vibrate) navigator.vibrate(ms || 10); }catch(e){}
  }

  ready(() => {
    if(document.documentElement.classList.contains("light")){
      document.body.classList.add("light");
    }

    if("serviceWorker" in navigator && !navigator.userAgent.includes(" WAR-DESK-Android/")){
      window.addEventListener("load", () => {
        navigator.serviceWorker.register("./sw.js")
          .then(reg => {
            try{ wdLog.info("[WAR DESK] Service Worker geregistreerd: " + (reg.scope || "")); }catch(e){}
          })
          .catch(err => {
            try{ wdLog.warn("[WAR DESK] Service Worker registratie mislukt: " + err.message); }catch(e){}
          });
      });
    }

    let clockTimer = null;

    const tick = () => {
      const el = $("clock");
      if(el) el.textContent = new Date().toLocaleTimeString("nl-NL", {
        hour: "2-digit", minute: "2-digit", second: "2-digit"
      });
    };

    const startClock = () => {
      if(clockTimer) return;
      tick();
      clockTimer = setInterval(tick, 1000);
    };

    const stopClock = () => {
      if(clockTimer){
        clearInterval(clockTimer);
        clockTimer = null;
      }
    };

    document.addEventListener("visibilitychange", () => {
      if(document.hidden) stopClock();
      else startClock();
    });

    window.addEventListener("pagehide", stopClock);
    window.addEventListener("pageshow", startClock);

    startClock();

    const themeBtn = $("btnTheme");
    if(themeBtn){
      themeBtn.addEventListener("click", () => {
        const isLight = document.documentElement.classList.toggle("light");
        document.body.classList.toggle("light", isLight);
        if(window.WDStorage) WDStorage.set("theme", isLight ? "light" : "dark");
        haptic(10);
      });
    }

    const views = {
      news: $("viewNews"),
      map: $("viewMap"),
      iptv: $("viewIptv"),
      vod: $("viewVod"),
      ai: $("viewAi")
    };

    const tabs = Array.from(document.querySelectorAll(".bottom-tabs .tab"));
    const isAndroid = navigator.userAgent.includes(" WAR-DESK-Android/");
    let currentView = "news";

    const saveScroll = (viewName) => {
      const position = String(window.scrollY || 0);
      try{
        sessionStorage.setItem("wardesk_scroll_" + viewName, position);
        if (isAndroid) window.WDStorage?.set("android_scroll_" + viewName, position);
      }catch(e){}
    };

    const restoreScroll = (viewName) => {
      try{
        const stored = sessionStorage.getItem("wardesk_scroll_" + viewName) ??
          (isAndroid ? window.WDStorage?.get("android_scroll_" + viewName) : "0");
        const y = parseInt(stored || "0", 10);
        requestAnimationFrame(() => { if (currentView === viewName) window.scrollTo(0, Math.max(0, y || 0)); });
      }catch(e){}
    };

    const showView = (name) => {
      if (currentView === name || !views[name]) return;
      const previous = currentView;
      saveScroll(previous);
      currentView = name;
      if (isAndroid) window.WDStorage?.set("android_last_view", name);
      Object.keys(views).forEach(k => {
        if(views[k]) views[k].hidden = (k !== name);
      });
      tabs.forEach(tab => {
        const active = tab.dataset.view === name;
        tab.classList.toggle("active", active);
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
      });
      restoreScroll(name);
      window.WarDesk?.events?.emit("view:changed", { view: name, previous });
    };

    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => {
        const view = tab.dataset.view;
        if (currentView !== view) haptic(10);
        showView(view);
      });
      tab.addEventListener("keydown", event => {
        let nextIndex;
        switch (event.key) {
          case "ArrowLeft": nextIndex = (index - 1 + tabs.length) % tabs.length; break;
          case "ArrowRight": nextIndex = (index + 1) % tabs.length; break;
          case "Home": nextIndex = 0; break;
          case "End": nextIndex = tabs.length - 1; break;
          default: return;
        }
        event.preventDefault();
        tabs[nextIndex].focus();
        tabs[nextIndex].click();
      });
    });

    window.addEventListener("pagehide", () => saveScroll(currentView));
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && isAndroid) saveScroll(currentView);
    });

    try{
      const params = new URLSearchParams(location.search);
      const requestedTab = params.get("tab") || (isAndroid && window.WDStorage?.get("android_last_view"));
      if(requestedTab && Object.hasOwn(views, requestedTab)){
        requestAnimationFrame(() => {
          const tabBtn = document.querySelector(`.bottom-tabs .tab[data-view="${requestedTab}"]`);
          if(tabBtn) tabBtn.click();
          try{
            const clean = location.pathname + (location.hash || "");
            history.replaceState(null, "", clean);
          }catch(e){}
        });
      }
    }catch(e){}

    const sheet = $("sheet");
    const overlay = $("sheetOverlay");

    const openSheet = () => {
      if(!sheet || !overlay) return;
      sheet.inert=false;
      $("btnMenu")?.setAttribute("aria-expanded","true");
      sheet.classList.add("open");
      overlay.classList.add("open");
      document.body.style.overflow = "hidden";
      $("sheetClose")?.focus({preventScroll:true});
      haptic(8);
    };
    const closeSheet = () => {
      if(!sheet || !overlay) return;
      if(!sheet.classList.contains("open"))return;
      sheet.classList.remove("open");
      sheet.inert=true;
      $("btnMenu")?.setAttribute("aria-expanded","false");
      $("btnMenu")?.focus({preventScroll:true});
      overlay.classList.remove("open");
      document.body.style.overflow = "";
    };

    const btnMenu = $("btnMenu");
    if(btnMenu) btnMenu.addEventListener("click", openSheet);
    const sheetClose = $("sheetClose");
    if(sheetClose) sheetClose.addEventListener("click", closeSheet);
    if(overlay) overlay.addEventListener("click", closeSheet);
    // Existing inline maintenance actions close through class changes; keep dialog state synchronized.
    if(sheet)new MutationObserver(()=>{const open=sheet.classList.contains("open");sheet.inert=!open;btnMenu?.setAttribute("aria-expanded",String(open));}).observe(sheet,{attributes:true,attributeFilter:["class"]});
    const activateTab=name=>tabs.find(tab=>tab.dataset.view===name)?.click();
    document.querySelectorAll("[data-open-view]").forEach(button=>button.addEventListener("click",()=>{closeSheet();activateTab(button.dataset.openView);}));
    $("wdOpenNewsSearch")?.addEventListener("click",()=>{closeSheet();activateTab("news");$("searchInput")?.focus();});
    for(const [id,action] of [["wdNewsRegion",value=>window.NewsAPI?.setCat(value)],["wdNewsSort",value=>window.NewsAPI?.setSort(value)],["wdNewsLayout",value=>window.NewsAPI?.setView(value)]]){
      $(id)?.addEventListener("change",e=>action(e.target.value));
    }
    $("wdNewsTopic")?.addEventListener("change",()=>window.NewsAPI?.render());

    Array.from(document.querySelectorAll(".sheet-item[data-cat]")).forEach(btn => {
      btn.addEventListener("click", e => {
        e.preventDefault();
        e.stopPropagation();
        closeSheet();
        activateTab("news");
        Array.from(document.querySelectorAll(".sheet-item[data-cat]")).forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        try{ if(window.NewsAPI) NewsAPI.setCat(btn.dataset.cat); }catch(err){}
      });
    });

    const bindSort = (id, sortValue) => {
      const btn = $(id);
      if(!btn) return;
      btn.addEventListener("click", e => {
        e.preventDefault();
        e.stopPropagation();
        closeSheet();
        activateTab("news");
        const imp = $("sortImportance"); if(imp) imp.classList.remove("active");
        const nn = $("sortNewest"); if(nn) nn.classList.remove("active");
        btn.classList.add("active");
        try{ if(window.NewsAPI) NewsAPI.setSort(sortValue); }catch(err){}
      });
    };
    bindSort("sortImportance", "importance");
    bindSort("sortNewest", "newest");

    const bindView = (id, viewValue) => {
      const btn = $(id);
      if(!btn) return;
      btn.addEventListener("click", e => {
        e.preventDefault();
        e.stopPropagation();
        closeSheet();
        activateTab("news");
        const c = $("viewCards"); if(c) c.classList.remove("active");
        const l = $("viewList"); if(l) l.classList.remove("active");
        btn.classList.add("active");
        try{ if(window.NewsAPI) NewsAPI.setView(viewValue); }catch(err){}
      });
    };
    bindView("viewCards", "cards");
    bindView("viewList", "list");

    const searchInput = $("searchInput");
    if(searchInput){
      let searchTimer;
      searchInput.addEventListener("input", () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          try{ if(window.NewsAPI) NewsAPI.setSearch(searchInput.value); }catch(err){}
        }, 250);
      });
    }

    let startY = 0, currentY = 0, dragging = false, canSwipeClose = false;
    if(sheet){
      sheet.addEventListener("touchstart", e => {
        if(e.touches.length !== 1) return;
        startY = e.touches[0].clientY;
        dragging = true;
        canSwipeClose = sheet.scrollTop<=0 && !!e.target.closest(".sheet-handle,.sheet-header");
      }, {passive: true});
      sheet.addEventListener("touchmove", e => {
        if(!dragging || e.touches.length !== 1) return;
        currentY = e.touches[0].clientY;
        const delta = currentY - startY;
        if(delta > 0 && canSwipeClose){
          if(e.cancelable) e.preventDefault();
          sheet.style.transform = `translateY(${delta}px)`;
        } else {
          if(delta < 0) canSwipeClose = false;
          dragging = false;
          sheet.style.transform = "";
        }
      }, {passive: false});
      sheet.addEventListener("touchend", () => {
        if(!dragging) return;
        dragging = false;
        if(canSwipeClose && currentY - startY > 100) closeSheet();
        sheet.style.transform = "";
        startY = currentY = 0;
        canSwipeClose = false;
      });
      sheet.addEventListener("touchcancel", () => {
        dragging = false;
        canSwipeClose = false;
        sheet.style.transform = "";
        startY = currentY = 0;
      });
    }

    document.addEventListener("keydown", e => {
      if(e.key==="Tab"&&sheet?.classList.contains("open")){
        const focusable=[...sheet.querySelectorAll("button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [tabindex=\"0\"]")].filter(el=>el.getClientRects().length>0);
        if(focusable.length){const first=focusable[0],last=focusable[focusable.length-1];if(e.shiftKey&&(document.activeElement===first||!sheet.contains(document.activeElement))){e.preventDefault();last.focus();}else if(!e.shiftKey&&(document.activeElement===last||!sheet.contains(document.activeElement))){e.preventDefault();first.focus();}}
        return;
      }
      if(e.key !== "Escape") return;
      const vodModal = $("vodDetailModal");
      if(vodModal && vodModal.classList.contains("show")) return;
      const modal = $("wdDetailModal");
      if(modal && modal.classList.contains("show")) return;
      if(document.querySelector(".map-wrap.fullscreen")) return;
      closeSheet();
    });

    const bb = $("breakingClose");
    if(bb){
      bb.addEventListener("click", e => {
        e.stopPropagation();
        const banner = $("breakingBanner");
        if(banner) banner.classList.remove("show");
      });
    }
    const banner = $("breakingBanner");
    if(banner){
      banner.addEventListener("click", e => {
        if(e.target.closest(".breaking-close")) return;
        const item = window.State?.lastBreakingItem;
        if(item?.link){
          window.open(item.link, "_blank", "noopener");
          banner.classList.remove("show");
        }
      });
    }

    let toastTimer;
    window.showToast = (msg) => {
      const t = $("toast");
      if(!t) return;
      t.textContent = msg;
      t.classList.add("show");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { t.classList.remove("show"); }, 2200);
    };

    wdLog.info("[WAR DESK] app-v12.js v13.4 geladen");
  });
})();
