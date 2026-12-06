/* WAR DESK — lokaal overzicht van gemelde controleclaims */

(function(){
  "use strict";

  var LOG = function(){
    try{ wdLog.info.apply(null, ["[CAPTURE]"].concat(Array.prototype.slice.call(arguments))); }catch(e){}
  };

  var HISTORY_KEY = "wardesk_capture_history";

  function getBus(){
    return window.WarDesk?.events;
  }

  function recordCapture(ev){
    if (!ev || !ev.city || !ev.actor || !ev.conflict) return;
    try {
      var decoded = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
      var history = Array.isArray(decoded) ? decoded : [];
      var entry = {
        timestamp: Date.now(),
        iso3: ev.conflict,
        admin1: ev.city,
        to: ev.actor,
        sources: ev.source ? [ev.source] : [],
        status: "reported"
      };
      var duplicate = history.some(function(row){
        return row.status === entry.status && row.iso3 === entry.iso3 &&
          row.admin1 === entry.admin1 && row.to === entry.to &&
          row.sources?.[0] === entry.sources[0] && entry.timestamp - row.timestamp < 86400000;
      });
      if (!duplicate) localStorage.setItem(HISTORY_KEY, JSON.stringify(history.concat(entry).slice(-200)));
    } catch(e){}
  }

  function init(){
    var bus = getBus();
    if (!bus){
      LOG("EventBus niet gevonden");
      return;
    }

    bus.on("city:control-changed", function(data){
      if (!data) return;
      if (data.type !== "capture" && data.action !== "capture") return;
      recordCapture({
        city: data.city,
        actor: data.controller,
        conflict: data.conflict,
        source: data.source
      });
    });

    LOG("Capture-tracker bewaart meldingen voor controle");
  }

  window.WDCaptureTracker = {
    version: "v2.1",
    init: init,
    record: recordCapture,
    getHistory: function(){
      try {
        var hist = localStorage.getItem(HISTORY_KEY);
        return hist ? JSON.parse(hist) : [];
      } catch(e){ return []; }
    }
  };

  if (document.readyState === "loading"){
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  

})();