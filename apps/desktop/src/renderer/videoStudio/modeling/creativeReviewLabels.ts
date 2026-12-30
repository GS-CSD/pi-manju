export const creativeRoleLabels:Record<string,string>={character:'角色',environment:'环境',props:'道具',lighting:'灯光',motion:'动作与镜头'};
const parts:Record<string,string>={jacket:'外套',waist:'腰部',neck:'颈部',face:'脸部',hair:'头发',ears:'耳朵','eye-whites':'眼白',irises:'虹膜',pupils:'瞳孔',brows:'眉毛',sleeves:'衣袖',forearms:'前臂',hands:'手部',trousers:'裤腿',shoes:'鞋',nose:'鼻子',lips:'嘴唇',seams:'衣服接缝'};
const subjects:Record<string,string>={person:'人物',armchair:'扶手椅',chair:'椅子',vase:'花瓶',bowl:'碗',lamp:'台灯'};
/** Friendly labels only. Requests always retain exact stored object names. */
export function creativeObjectLabel(name:string){
 const match=/^subject-([a-z]+)-(\d+)-(.+)$/.exec(name);
 if(!match||!subjects[match[1]])return name;
 const part=parts[match[3]]??(/^\d+$/.test(match[3])?'':match[3]);
 return `${subjects[match[1]]} ${match[2]}${part?' · '+part:''}`;
}
