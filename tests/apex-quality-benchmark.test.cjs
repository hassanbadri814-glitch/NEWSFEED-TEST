const {test}=require('node:test');
const assert=require('node:assert/strict');
// Fixed synthetic cases; validates routing, not language-model intelligence.
const cases=[
  [
    "Sancties en diplomatie",
    "research",
    [
      "diplomacy",
      "economy"
    ]
  ],
  [
    "Analyseer de historische achtergrond",
    "research",
    [
      "history"
    ]
  ],
  [
    "Wat betekent inflatie?",
    "brief",
    [
      "economy"
    ]
  ],
  [
    "Onderzoek mensenrechten en verkiezingen",
    "research",
    [
      "diplomacy",
      "humanitarian"
    ]
  ],
  [
    "Klopt deze bron over energie?",
    "research",
    [
      "verification",
      "economy"
    ]
  ],
  [
    "Wat is een zonsverduistering?",
    "brief",
    []
  ],
  [
    "Vergelijk de geschiedenis van verdragen en handel",
    "research",
    [
      "diplomacy",
      "economy",
      "history"
    ]
  ],
  [
    "Analyseer mogelijke maatschappelijke gevolgen",
    "research",
    [
      "scenarios"
    ]
  ]
];
for(const [question,mode,lenses] of cases){
  test('routing: '+question,async()=>{
    const {planResearch}=await import('../worker-web-search.mjs');
    const result=planResearch(question);
    assert.equal(result.mode,mode);
    assert.deepEqual(result.lenses,lenses);
  });
}
test('attribution benchmark excludes unsupported text and invalid indices',async()=>{
  const {collectGrounding}=await import('../worker-web-search.mjs');
  const g=collectGrounding('Openbaar document gepubliceerd.',{
    groundingChunks:[{web:{uri:'https://example.org/',title:'Document'}},{web:{uri:'javascript:alert(1)'}}],
    groundingSupports:[{segment:{text:'Openbaar document gepubliceerd.'},groundingChunkIndices:[0,1,99]},
      {segment:{text:'Verzonnen passage'},groundingChunkIndices:[0]}]
  });
  assert.equal(g.sources.length,1);
  assert.deepEqual(g.passages,[{passage:'Openbaar document gepubliceerd.',sourceIds:[1]}]);
});
