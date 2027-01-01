/** Bounded local vocabulary, not language-model reasoning. Match nouns separately
 * from descriptive modifiers so `man` cannot match `fishermans_hat`. */
export const modelSubjects = {
  person: ['成年人物','成年人','人物','成人','男人','女人','human','person','adult','woman','man','character','people'],
  armchair: ['扶手椅','armchair'], chair: ['椅子','chair'], vase: ['花瓶','vase'],
  bowl: ['碗','bowl'], table: ['桌子','table','desk'], lamp: ['台灯','lamp'],
  rock: ['石头','岩石','rock'], plant: ['植物','盆栽','plant'],
  barrel: ['木桶','barrel'], sofa: ['沙发','sofa'], bench: ['长椅','bench'],
  lantern: ['灯笼','lantern'], statue: ['雕像','statue','bust'], crate: ['箱子','crate'],
  teapot: ['茶壶','teapot'], kettle: ['水壶','kettle'], hat: ['帽子','hat'],
  shoe: ['鞋子','shoe'], backpack: ['背包','backpack'], bag: ['皮包','bag'],
  stump: ['树桩','stump'], mushroom: ['蘑菇','mushroom'], camera: ['相机','camera'],
} as const;
export type ModelSubject = keyof typeof modelSubjects;
export function subjectOccurrences(text: string,bindings:readonly {id:string;kind:string}[] = []) {
  const matches: {kind: ModelSubject; start: number; end: number; word:string;instanceId?:string}[] = [];
  const ids=explicitObjectIds(text);
  for(const m of ids){const persisted=bindings.find(b=>b.id===m[0]);const kind=(persisted?.kind??Object.keys(modelSubjects).find(k=>m[0].toLowerCase().startsWith('object-'+k+'-'))) as ModelSubject|undefined;if(kind&&kind in modelSubjects)matches.push({kind,start:m.index!,end:m.index!+m[0].length,word:m[0],instanceId:m[0]});}
  for (const [kind, aliases] of Object.entries(modelSubjects)) for (const alias of aliases) {
    const re = new RegExp(/^[a-z]+$/.test(alias) ? `\\b${alias}s?\\b` : alias, 'gi');
    for (const m of text.matchAll(re)) if(!ids.some(id=>m.index!<id.index!+id[0].length&&m.index!+m[0].length>id.index!))matches.push({kind: kind as ModelSubject, start: m.index!, end: m.index! + m[0].length,word:m[0]});
  }
  matches.sort((a,b) => a.start-b.start || b.end-a.end);
  const kept: typeof matches = [];
  for (const m of matches) if (!kept.some(k => m.start < k.end && m.end > k.start)) {
    const prior=kept.at(-1);
    if(prior?.instanceId&&!m.instanceId&&prior.kind===m.kind&&/^\s*$/.test(text.slice(prior.end,m.start))){prior.end=m.end;prior.word=text.slice(prior.start,m.end);}else kept.push(m);
  }
  return kept;
}
/** Mask the entire ID-like token, including invalid case/prefix variants. */
export function explicitObjectIds(text:string){return [...text.matchAll(/[A-Za-z0-9_-]*object-[A-Za-z0-9_-]*/gi)];}
/** Unique categories are suitable for catalogue scoring, not object inventory. */
export function subjectMentions(text: string): ModelSubject[] {
  return [...new Set(subjectOccurrences(text).map(m => m.kind))];
}
export function subjectMatches(kind: ModelSubject, text: string) {
  if (kind === 'person' && /\b(?:statue|sculpture|bust|mannequin|hat)\b/i.test(text)) return false;
  const subjects = subjectMentions(text.replace(/_/g,' '));
  return subjects.includes(kind) || kind === 'chair' && subjects.includes('armchair');
}
