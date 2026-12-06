(function(){
  "use strict";
  const PAGE_SIZE = 12;
  function pageStart(history, visible = PAGE_SIZE){
    const length=Array.isArray(history)?history.length:0;
    const count=Number.isSafeInteger(visible)&&visible>=PAGE_SIZE?visible:PAGE_SIZE;
    let start=Math.max(0,length-count);
    // Keep the initiating question with the first visible answer.
    if(start>0&&history[start]?.role==="ai"&&history[start-1]?.role==="user")start--;
    return start;
  }
  function repeatDraft(history,index){
    if(!Array.isArray(history)||!Number.isInteger(index)||history[index]?.role!=="ai")return null;
    for(let i=index-1;i>=0;i--){
      const entry=history[i];
      if(entry?.role!=="user")continue;
      if(typeof entry.text!=="string"||!entry.text.trim()||entry.text.length>4000)return null;
      const mode=typeof entry.webSearch==="boolean"?entry.webSearch:
        history[index].research||history[index].provider==="Gemini · internet"?true:null;
      return {text:entry.text,webSearch:mode};
    }
    return null;
  }
  function restoreHistory(value,limit=40){
    if(!Array.isArray(value))throw Error("Ongeldige chatgeschiedenis");
    const recent=value.slice(-limit);
    const messages=recent.filter(row=>row&&["user","ai"].includes(row.role)&&typeof row.text==="string");
    return {messages,invalid:recent.length-messages.length};
  }
  const api={PAGE_SIZE,pageStart,repeatDraft,restoreHistory};
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
  else window.WDAIHistory=api;
})();
