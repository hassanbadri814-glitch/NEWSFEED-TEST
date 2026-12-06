(function(){
  "use strict";
  // Render report bodies only on demand. A new search or closing the dialog
  // releases the DOM nodes and their associated listeners.
  function bindLazyReports(container, entries, renderBody, bindActions){
    const records=new Map(entries.map(entry=>[entry.record.id,entry]));
    for(const panel of container.querySelectorAll("details[data-apex-record]")){
      const entry=records.get(panel.dataset.apexRecord);
      const body=panel.querySelector("[data-apex-body]");
      if(!entry||!body)continue;
      let mounted=false;
      function sync(){
        if(!panel.open){
          if(mounted){body.replaceChildren();mounted=false;}
          return;
        }
        if(mounted)return;
        body.innerHTML=renderBody(entry.record,entry.reasons);
        bindActions(body);
        mounted=true;
      }
      panel.addEventListener("toggle",sync);
      sync();
    }
  }
  const api={bindLazyReports};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
  else window.WDApexLibraryView=api;
})();
