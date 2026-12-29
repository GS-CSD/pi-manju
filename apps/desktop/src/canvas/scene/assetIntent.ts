/** Local material taxonomy, not a scene/subject template. Never transmit raw names or briefs. */
export function materialKeywords(value:string):string[]{
 const t=value.toLowerCase();const rules:Array<[RegExp,string[]]>=[[/leather|皮革|皮包|邮包|satchel/,['leather','brown']],[/asphalt|沥青|road|路面/,['asphalt']],[/wood|timber|木材|木纹/,['wood']],[/stone|石材|岩石/,['stone']],[/fabric|cloth|面料|织物/,['fabric']],[/rust|生锈/,['rust','metal']]];
 return rules.find(([r])=>r.test(t))?.[1]??[];
}
