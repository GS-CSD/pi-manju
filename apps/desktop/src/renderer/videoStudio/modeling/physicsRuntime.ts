let runtime:Promise<typeof import('@dimforge/rapier3d-compat')>|undefined;
/** Initialize WASM once; reinitialization invalidates existing worlds. */
export function loadPhysicsRuntime(){return runtime??=(async()=>{const module=await import('@dimforge/rapier3d-compat');await module.init();return module})().catch(error=>{runtime=undefined;throw error})}
