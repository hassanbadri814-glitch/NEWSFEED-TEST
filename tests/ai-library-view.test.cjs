const {test}=require('node:test');
const assert=require('node:assert/strict');
const {bindLazyReports}=require('../ai-library-view.js');
function fixture(id,open=false){
  let listener;
  const body={innerHTML:'',replaceChildren(){this.innerHTML='';}};
  const panel={open,dataset:{apexRecord:id},querySelector:()=>body,
    addEventListener(type,fn){assert.equal(type,'toggle');listener=fn;},
    toggle(next){this.open=next;listener?.();}};
  return {panel,body};
}
function mount(panels,entries){
  const rendered=[],bound=[];
  bindLazyReports({querySelectorAll:()=>panels},entries,(record,reasons)=>{
    rendered.push(record.id);return record.answer+' / '+reasons.join(',');
  },body=>bound.push(body));
  return {rendered,bound};
}
test('closed archive cards do not render any research bodies',()=>{
  const cards=Array.from({length:30},(_,i)=>fixture(String(i)));
  const entries=cards.map(({panel})=>({record:{id:panel.dataset.apexRecord,answer:'Report'},reasons:[]}));
  const state=mount(cards.map(x=>x.panel),entries);
  assert.equal(state.rendered.length,0);
  cards[8].panel.toggle(true);
  assert.deepEqual(state.rendered,['8']);
  assert.equal(state.bound.length,1);
  cards[8].panel.toggle(true);
  assert.equal(state.rendered.length,1);
});
test('closing a report releases its body and reopening binds fresh actions',()=>{
  const {panel,body}=fixture('a');
  const state=mount([panel],[{record:{id:'a',answer:'Original'},reasons:['economy']}]);
  panel.toggle(true);
  assert.equal(body.innerHTML,'Original / economy');
  panel.toggle(false);
  assert.equal(body.innerHTML,'');
  panel.toggle(true);
  assert.deepEqual(state.rendered,['a','a']);
  assert.equal(state.bound.length,2);
});
test('unknown cards stay empty and initially open cards render once',()=>{
  const known=fixture('a',true),unknown=fixture('x',true);
  const state=mount([known.panel,unknown.panel],[{record:{id:'a',answer:'Known'},reasons:[]}]);
  assert.deepEqual(state.rendered,['a']);
  assert.equal(unknown.body.innerHTML,'');
  assert.equal(known.body.innerHTML,'Known / ');
});
