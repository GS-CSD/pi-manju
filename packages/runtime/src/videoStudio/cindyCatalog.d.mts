type RouteModel = {id:string; mode?:string; group?:string; disabled?:boolean; status?:string; availability?:string};
type CatalogEntry = {id:string; name:string; contextWindow?:number; discoveredMetadata?:{supportsImageInput?:boolean; mode?:string; group?:string}};
export function parseModelsListResponse(payload:unknown, sourceUrl?:string): CatalogEntry[] | null;
export function isModelSelectableForNewRoute(model:RouteModel, options?:{userProvider?:boolean}): boolean;
