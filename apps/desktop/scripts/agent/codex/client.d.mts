export function startCodex(directory:string, options?:{config?:Record<string,unknown>;env?:Record<string,string>;onEvent?:(message:{method:string;params?:Record<string,unknown>})=>void;onExit?:()=>void}):{
  initialize():Promise<void>;rpc(method:string,params:unknown):Promise<any>;close():Promise<void>
};
